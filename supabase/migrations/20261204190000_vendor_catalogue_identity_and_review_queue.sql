-- Vendor-side product identity matching and pending catalogue review.
-- Vendors keep their own product names. Only a confirmed master match creates a listing.
-- Unmatched vendor products are submitted to this queue; they do not create master rows.

ALTER TABLE public.universal_products
  ADD COLUMN IF NOT EXISTS packaging_type text;

ALTER TABLE public.products
  ADD COLUMN IF NOT EXISTS pack_size text,
  ADD COLUMN IF NOT EXISTS product_variant text,
  ADD COLUMN IF NOT EXISTS packaging_type text;

ALTER TABLE public.universal_product_aliases
  ADD COLUMN IF NOT EXISTS packaging_normalized text NOT NULL DEFAULT '';

CREATE OR REPLACE FUNCTION public.rivocity_normalize_pack(p_value text)
RETURNS text
LANGUAGE plpgsql
IMMUTABLE
PARALLEL SAFE
SET search_path = public
AS $$
DECLARE
  v_value text := lower(trim(coalesce(p_value, '')));
  v_parts text[];
  v_amount numeric;
  v_unit text;
BEGIN
  IF v_value = '' THEN RETURN ''; END IF;
  v_parts := regexp_match(v_value, '^([0-9]+(?:[.][0-9]+)?)\s*(ml|millilit(?:er|re)s?|l|ltr|lit(?:er|re)s?|g|gm|gms|gram(?:s)?|kg|kilogram(?:s)?)$');
  IF v_parts IS NULL THEN
    RETURN regexp_replace(v_value, '[[:space:]]+', '', 'g');
  END IF;

  v_amount := v_parts[1]::numeric;
  v_unit := v_parts[2];
  IF v_unit IN ('l', 'ltr', 'liter', 'litre', 'liters', 'litres') THEN
    v_amount := v_amount * 1000;
    v_unit := 'ml';
  ELSIF v_unit IN ('kg', 'kilogram', 'kilograms') THEN
    v_amount := v_amount * 1000;
    v_unit := 'g';
  ELSIF v_unit IN ('gm', 'gms', 'gram', 'grams') THEN
    v_unit := 'g';
  ELSIF v_unit IN ('milliliter', 'milliliters', 'millilitre', 'millilitres') THEN
    v_unit := 'ml';
  END IF;

  RETURN to_char(v_amount, 'FM999999999999990.################') || v_unit;
END;
$$;

CREATE OR REPLACE FUNCTION public.rivocity_normalize_uom(p_value text)
RETURNS text
LANGUAGE sql
IMMUTABLE
PARALLEL SAFE
SET search_path = public
AS $func$
  SELECT CASE lower(trim(coalesce(p_value, '')))
    WHEN 'ltr' THEN 'l'
    WHEN 'litre' THEN 'l'
    WHEN 'liter' THEN 'l'
    WHEN 'litres' THEN 'l'
    WHEN 'liters' THEN 'l'
    WHEN 'gm' THEN 'g'
    WHEN 'gms' THEN 'g'
    WHEN 'gram' THEN 'g'
    WHEN 'grams' THEN 'g'
    WHEN 'kgs' THEN 'kg'
    WHEN 'pc' THEN 'pcs'
    WHEN 'piece' THEN 'pcs'
    WHEN 'pieces' THEN 'pcs'
    ELSE lower(trim(coalesce(p_value, '')))
  END;
$func$;

-- Any alias inserted by an admin is automatically bound to the master's
-- complete identity. This keeps legacy manual alias inserts searchable safely.
CREATE OR REPLACE FUNCTION public.sync_universal_product_alias_columns()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $func$
DECLARE
  v_master public.universal_products%ROWTYPE;
BEGIN
  NEW.alias_name := coalesce(nullif(trim(NEW.alias_name), ''), nullif(trim(NEW.alias), ''));
  NEW.alias := coalesce(nullif(trim(NEW.alias_name), ''), nullif(trim(NEW.alias), ''));
  NEW.normalized_alias := public.rivocity_normalize_product_name(NEW.alias_name);

  SELECT * INTO v_master
  FROM public.universal_products
  WHERE id = NEW.universal_product_id;

  IF FOUND THEN
    NEW.brand_normalized := coalesce(nullif(NEW.brand_normalized, ''), lower(trim(coalesce(v_master.brand, ''))));
    NEW.pack_normalized := coalesce(nullif(NEW.pack_normalized, ''), public.rivocity_normalize_pack(coalesce(v_master.weight, v_master.pack_size, '')));
    NEW.unit_normalized := coalesce(nullif(NEW.unit_normalized, ''), public.rivocity_normalize_uom(v_master.unit));
    NEW.variant_normalized := coalesce(nullif(NEW.variant_normalized, ''), public.rivocity_normalize_product_name(v_master.product_variant));
    NEW.packaging_normalized := coalesce(nullif(NEW.packaging_normalized, ''), public.rivocity_normalize_product_name(v_master.packaging_type));
  END IF;
  RETURN NEW;
END;
$func$;

-- Backfill old aliases to the current normalized identity format.
UPDATE public.universal_product_aliases a
SET brand_normalized = lower(trim(coalesce(up.brand, ''))),
    pack_normalized = public.rivocity_normalize_pack(coalesce(up.weight, up.pack_size, '')),
    unit_normalized = public.rivocity_normalize_uom(up.unit),
    variant_normalized = public.rivocity_normalize_product_name(up.product_variant),
    packaging_normalized = public.rivocity_normalize_product_name(up.packaging_type)
FROM public.universal_products up
WHERE up.id = a.universal_product_id;

-- Replace the previous five-argument resolver. The browser passes all seven
-- arguments explicitly, avoiding ambiguity between overloaded defaulted RPCs.
DROP FUNCTION IF EXISTS public.resolve_vendor_import_master(text,text,text,text,text);

CREATE OR REPLACE FUNCTION public.resolve_vendor_import_master(
  p_name text,
  p_brand text,
  p_pack_size text,
  p_unit text,
  p_variant text,
  p_barcode text,
  p_packaging_type text
)
RETURNS TABLE(universal_product_id uuid, match_method text)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_name_key text := public.rivocity_normalize_product_name(p_name);
  v_brand_key text := lower(trim(coalesce(p_brand, '')));
  v_pack_key text := public.rivocity_normalize_pack(p_pack_size);
  v_unit_key text := public.rivocity_normalize_uom(p_unit);
  v_variant_key text := public.rivocity_normalize_product_name(p_variant);
  v_packaging_key text := public.rivocity_normalize_product_name(p_packaging_type);
  v_barcode text := nullif(regexp_replace(trim(coalesce(p_barcode, '')), '[[:space:]]+', '', 'g'), '');
  v_match_id uuid;
  v_match_count integer;
  v_method text;
BEGIN
  IF auth.uid() IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.vendors v WHERE v.auth_user_id = auth.uid()
  ) THEN
    RAISE EXCEPTION 'Authenticated user is not linked to a vendor';
  END IF;

  IF v_name_key = '' AND v_barcode IS NULL THEN RETURN; END IF;

  -- A barcode is the strongest identifier, but populated conflicting attributes
  -- must prevent a false link (e.g. same barcode with a different pack variant).
  IF v_barcode IS NOT NULL THEN
    WITH barcode_candidates AS (
      SELECT up.id
      FROM public.universal_products up
      WHERE regexp_replace(coalesce(up.barcode, ''), '[[:space:]]+', '', 'g') = v_barcode
        AND (v_brand_key = '' OR lower(trim(coalesce(up.brand, ''))) = v_brand_key)
        AND (v_pack_key = '' OR public.rivocity_normalize_pack(coalesce(up.weight, up.pack_size, '')) = v_pack_key)
        AND (v_unit_key = '' OR public.rivocity_normalize_uom(up.unit) = v_unit_key)
        AND (v_variant_key = '' OR public.rivocity_normalize_product_name(up.product_variant) = v_variant_key)
        AND (v_packaging_key = '' OR public.rivocity_normalize_product_name(up.packaging_type) = v_packaging_key)
    )
    SELECT count(DISTINCT id), min(id::text)::uuid
    INTO v_match_count, v_match_id
    FROM barcode_candidates;

    IF v_match_count = 1 THEN
      RETURN QUERY SELECT v_match_id, 'barcode'::text;
    END IF;
    -- If a barcode was supplied but did not resolve uniquely, do not fall back
    -- to a name match: that could silently link a conflicting barcode to a SKU.
    RETURN;
  END IF;

  -- Without a barcode, require explicit brand, pack and unit evidence.
  -- Empty incoming fields must never compare equal to empty master fields and
  -- create a false-positive exact match. Variant and packaging may be blank
  -- only when both sides are genuinely blank (the equality predicates below).
  IF v_brand_key = '' OR v_pack_key = '' OR v_unit_key = '' THEN
    RETURN;
  END IF;

  WITH candidates AS (
    SELECT up.id,
      'normalized_name'::text AS method
    FROM public.universal_products up
    WHERE v_name_key <> ''
      AND public.rivocity_normalize_product_name(up.name) = v_name_key
      AND lower(trim(coalesce(up.brand, ''))) = v_brand_key
      AND public.rivocity_normalize_pack(coalesce(up.weight, up.pack_size, '')) = v_pack_key
      AND public.rivocity_normalize_uom(up.unit) = v_unit_key
      AND public.rivocity_normalize_product_name(up.product_variant) = v_variant_key
      AND public.rivocity_normalize_product_name(up.packaging_type) = v_packaging_key

    UNION

    SELECT a.universal_product_id,
      'known_alias'::text AS method
    FROM public.universal_product_aliases a
    WHERE v_name_key <> ''
      AND a.normalized_alias = v_name_key
      AND a.brand_normalized = v_brand_key
      AND a.pack_normalized = v_pack_key
      AND a.unit_normalized = v_unit_key
      AND a.variant_normalized = v_variant_key
      AND coalesce(a.packaging_normalized, '') = v_packaging_key
  )
  SELECT count(DISTINCT id), min(id::text)::uuid, min(method)
  INTO v_match_count, v_match_id, v_method
  FROM candidates;

  IF v_match_count = 1 THEN
    RETURN QUERY SELECT v_match_id, v_method;
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.resolve_vendor_import_master(text,text,text,text,text,text,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.resolve_vendor_import_master(text,text,text,text,text,text,text) TO authenticated;

-- Pending submissions preserve the vendor's original product name and all
-- submitted commercial/identity data until an admin links or creates a master.
CREATE TABLE IF NOT EXISTS public.vendor_catalogue_match_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  vendor_id uuid NOT NULL REFERENCES public.vendors(id) ON DELETE CASCADE,
  vendor_product_name text NOT NULL,
  brand text,
  barcode text,
  sku text,
  pack_size text,
  unit text,
  product_variant text,
  packaging_type text,
  imported_payload jsonb NOT NULL,
  request_fingerprint text NOT NULL,
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'approved', 'rejected', 'duplicate')),
  linked_universal_product_id uuid REFERENCES public.universal_products(id) ON DELETE SET NULL,
  reviewed_by uuid,
  reviewed_at timestamptz,
  review_note text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT vendor_catalogue_match_requests_vendor_fingerprint_unique
    UNIQUE (vendor_id, request_fingerprint)
);

CREATE INDEX IF NOT EXISTS vendor_catalogue_match_requests_status_created_idx
  ON public.vendor_catalogue_match_requests (status, created_at DESC);
CREATE INDEX IF NOT EXISTS vendor_catalogue_match_requests_vendor_status_idx
  ON public.vendor_catalogue_match_requests (vendor_id, status, created_at DESC);

REVOKE ALL ON TABLE public.vendor_catalogue_match_requests FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.submit_vendor_catalogue_match_requests(p_requests jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_vendor_id uuid;
  v_item jsonb;
  v_name text;
  v_brand text;
  v_barcode text;
  v_pack text;
  v_unit text;
  v_variant text;
  v_packaging text;
  v_fingerprint text;
  v_submitted integer := 0;
  v_existing integer := 0;
BEGIN
  SELECT id INTO v_vendor_id
  FROM public.vendors
  WHERE auth_user_id = auth.uid()
  LIMIT 1;

  IF v_vendor_id IS NULL THEN
    RAISE EXCEPTION 'Authenticated user is not linked to a vendor';
  END IF;
  IF jsonb_typeof(p_requests) <> 'array' THEN
    RAISE EXCEPTION 'p_requests must be a JSON array';
  END IF;

  FOR v_item IN SELECT value FROM jsonb_array_elements(p_requests) AS rows(value) LOOP
    v_name := nullif(trim(v_item->>'name'), '');
    IF v_name IS NULL THEN CONTINUE; END IF;

    -- The queue accepts only unmatched products. A selected master ID must go
    -- through the normal vendor listing importer, never through this queue.
    IF nullif(trim(v_item->>'catalogProductId'), '') IS NOT NULL THEN
      CONTINUE;
    END IF;

    v_brand := nullif(trim(v_item->>'brand'), '');
    v_barcode := nullif(trim(v_item->>'barcode'), '');
    v_pack := nullif(trim(coalesce(v_item->>'packSize', v_item->>'weight')), '');
    v_unit := nullif(trim(v_item->>'unit'), '');
    v_variant := nullif(trim(v_item->>'productVariant'), '');
    v_packaging := nullif(trim(v_item->>'packagingType'), '');

    v_fingerprint := md5(concat_ws('|',
      public.rivocity_normalize_product_name(v_name),
      lower(coalesce(v_brand, '')),
      coalesce(v_barcode, ''),
      public.rivocity_normalize_pack(v_pack),
      public.rivocity_normalize_uom(v_unit),
      public.rivocity_normalize_product_name(v_variant),
      public.rivocity_normalize_product_name(v_packaging)
    ));

    INSERT INTO public.vendor_catalogue_match_requests (
      vendor_id, vendor_product_name, brand, barcode, sku, pack_size, unit,
      product_variant, packaging_type, imported_payload, request_fingerprint
    ) VALUES (
      v_vendor_id, v_name, v_brand, v_barcode,
      nullif(trim(v_item->>'sku'), ''), v_pack, v_unit,
      v_variant, v_packaging, v_item, v_fingerprint
    )
    ON CONFLICT (vendor_id, request_fingerprint) DO UPDATE
    SET vendor_product_name = EXCLUDED.vendor_product_name,
        brand = EXCLUDED.brand,
        barcode = EXCLUDED.barcode,
        sku = EXCLUDED.sku,
        pack_size = EXCLUDED.pack_size,
        unit = EXCLUDED.unit,
        product_variant = EXCLUDED.product_variant,
        packaging_type = EXCLUDED.packaging_type,
        imported_payload = EXCLUDED.imported_payload,
        updated_at = now()
    WHERE public.vendor_catalogue_match_requests.status = 'pending';

    IF FOUND THEN
      v_submitted := v_submitted + 1;
    ELSE
      v_existing := v_existing + 1;
    END IF;
  END LOOP;

  RETURN jsonb_build_object(
    'submitted', v_submitted,
    'already_pending', v_existing
  );
END;
$$;

REVOKE ALL ON FUNCTION public.submit_vendor_catalogue_match_requests(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.submit_vendor_catalogue_match_requests(jsonb) TO authenticated;


-- Admin-only queue reader. Vendors cannot read other vendors' pending requests.
CREATE OR REPLACE FUNCTION public.admin_list_vendor_catalogue_match_requests()
RETURNS TABLE (
  request_id uuid,
  vendor_id uuid,
  vendor_product_name text,
  brand text,
  barcode text,
  sku text,
  pack_size text,
  unit text,
  product_variant text,
  packaging_type text,
  imported_payload jsonb,
  status text,
  created_at timestamptz
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF auth.uid() IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.admin_users au WHERE au.auth_user_id = auth.uid()
  ) THEN
    RAISE EXCEPTION 'Admin access required';
  END IF;

  RETURN QUERY
  SELECT r.id, r.vendor_id, r.vendor_product_name, r.brand, r.barcode, r.sku,
    r.pack_size, r.unit, r.product_variant, r.packaging_type,
    r.imported_payload, r.status, r.created_at
  FROM public.vendor_catalogue_match_requests r
  WHERE r.status = 'pending'
  ORDER BY r.created_at ASC;
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_decide_vendor_catalogue_match_request(
  p_request_id uuid,
  p_decision text,
  p_universal_product_id uuid DEFAULT NULL,
  p_review_note text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_request public.vendor_catalogue_match_requests%ROWTYPE;
  v_master public.universal_products%ROWTYPE;
  v_payload jsonb;
  v_product_id uuid;
  v_price numeric;
  v_stock numeric;
BEGIN
  IF auth.uid() IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.admin_users au WHERE au.auth_user_id = auth.uid()
  ) THEN
    RAISE EXCEPTION 'Admin access required';
  END IF;

  SELECT * INTO v_request
  FROM public.vendor_catalogue_match_requests
  WHERE id = p_request_id AND status = 'pending'
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Pending vendor catalogue request not found';
  END IF;

  IF p_decision = 'reject' THEN
    UPDATE public.vendor_catalogue_match_requests
    SET status = 'rejected', reviewed_by = auth.uid(),
        reviewed_at = now(), review_note = p_review_note, updated_at = now()
    WHERE id = p_request_id;
    RETURN jsonb_build_object('request_id', p_request_id, 'status', 'rejected');
  END IF;

  IF p_decision <> 'approve' OR p_universal_product_id IS NULL THEN
    RAISE EXCEPTION 'Choose approve with a master product ID, or reject';
  END IF;

  SELECT * INTO v_master
  FROM public.universal_products
  WHERE id = p_universal_product_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Selected master catalogue product does not exist';
  END IF;

  -- Guard against obvious identity conflicts even when an admin selects a link.
  IF nullif(trim(v_request.brand), '') IS NOT NULL
     AND nullif(trim(v_master.brand), '') IS NOT NULL
     AND lower(trim(v_request.brand)) <> lower(trim(v_master.brand)) THEN
    RAISE EXCEPTION 'Brand conflict: request and master product brands differ';
  END IF;

  IF nullif(trim(v_request.barcode), '') IS NOT NULL
     AND nullif(trim(v_master.barcode), '') IS NOT NULL
     AND regexp_replace(v_request.barcode, '[[:space:]]+', '', 'g')
         <> regexp_replace(v_master.barcode, '[[:space:]]+', '', 'g') THEN
    RAISE EXCEPTION 'Barcode conflict: request and master product barcodes differ';
  END IF;

  IF nullif(trim(v_request.pack_size), '') IS NOT NULL
     AND nullif(trim(coalesce(v_master.weight, v_master.pack_size, '')), '') IS NOT NULL
     AND public.rivocity_normalize_pack(v_request.pack_size)
         <> public.rivocity_normalize_pack(coalesce(v_master.weight, v_master.pack_size, '')) THEN
    RAISE EXCEPTION 'Pack-size conflict: request and master product pack sizes differ';
  END IF;

  IF nullif(trim(v_request.unit), '') IS NOT NULL
     AND nullif(trim(v_master.unit), '') IS NOT NULL
     AND public.rivocity_normalize_uom(v_request.unit)
         <> public.rivocity_normalize_uom(v_master.unit) THEN
    RAISE EXCEPTION 'Unit conflict: request and master product units differ';
  END IF;

  IF nullif(trim(v_request.product_variant), '') IS NOT NULL
     AND nullif(trim(v_master.product_variant), '') IS NOT NULL
     AND public.rivocity_normalize_product_name(v_request.product_variant)
         <> public.rivocity_normalize_product_name(v_master.product_variant) THEN
    RAISE EXCEPTION 'Variant conflict: request and master product variants differ';
  END IF;

  IF nullif(trim(v_request.packaging_type), '') IS NOT NULL
     AND nullif(trim(v_master.packaging_type), '') IS NOT NULL
     AND public.rivocity_normalize_product_name(v_request.packaging_type)
         <> public.rivocity_normalize_product_name(v_master.packaging_type) THEN
    RAISE EXCEPTION 'Packaging conflict: request and master product packaging differs';
  END IF;

  v_payload := v_request.imported_payload;
  v_price := nullif(v_payload->>'sellingPrice', '')::numeric;
  v_stock := coalesce(nullif(v_payload->>'stock', '')::numeric, 0);

  INSERT INTO public.products (
    vendor_id, universal_product_id, name, brand, description, category_id,
    price, cost_price, mrp, stock, image_url, status, barcode, sku,
    manufacturer, weight, unit, pack_size, product_variant, packaging_type,
    purchase_rate, selling_rate, low_stock_threshold
  ) VALUES (
    v_request.vendor_id, v_master.id, v_request.vendor_product_name,
    coalesce(v_request.brand, v_master.brand),
    nullif(trim(v_payload->>'description'), ''),
    CASE WHEN coalesce(v_payload->>'categoryId', '') ~* '^[0-9a-f-]{36}$'
      THEN (v_payload->>'categoryId')::uuid ELSE NULL END,
    v_price,
    nullif(v_payload->>'costPrice', '')::numeric,
    nullif(v_payload->>'mrp', '')::numeric,
    v_stock,
    (SELECT image_url FROM public.universal_products WHERE id = v_master.id),
    CASE WHEN coalesce(v_price, 0) > 0 AND v_stock > 0 THEN 'active' ELSE 'inactive' END,
    v_request.barcode, v_request.sku,
    nullif(trim(v_payload->>'manufacturer'), ''),
    coalesce(v_request.pack_size, nullif(trim(v_payload->>'weight'), '')),
    v_request.unit, v_request.pack_size, v_request.product_variant, v_request.packaging_type,
    coalesce(nullif(v_payload->>'purchaseRate', '')::numeric, nullif(v_payload->>'costPrice', '')::numeric),
    v_price,
    coalesce(nullif(v_payload->>'lowStockThreshold', '')::integer, 5)
  )
  RETURNING id INTO v_product_id;

  -- Learn this vendor's exact uploaded name as an admin-approved alias.
  -- The alias trigger fills the complete master identity dimensions.
  IF nullif(trim(v_request.vendor_product_name), '') IS NOT NULL THEN
    INSERT INTO public.universal_product_aliases (
      universal_product_id, alias_name, alias, source
    )
    SELECT v_master.id, trim(v_request.vendor_product_name),
      trim(v_request.vendor_product_name), 'admin_approved_vendor_alias'
    WHERE NOT EXISTS (
      SELECT 1 FROM public.universal_product_aliases existing
      WHERE existing.normalized_alias = public.rivocity_normalize_product_name(v_request.vendor_product_name)
        AND existing.brand_normalized = lower(trim(coalesce(v_master.brand, '')))
        AND existing.pack_normalized = public.rivocity_normalize_pack(coalesce(v_master.weight, v_master.pack_size, ''))
        AND existing.unit_normalized = public.rivocity_normalize_uom(v_master.unit)
        AND existing.variant_normalized = public.rivocity_normalize_product_name(v_master.product_variant)
        AND coalesce(existing.packaging_normalized, '') = public.rivocity_normalize_product_name(v_master.packaging_type)
        AND existing.universal_product_id <> v_master.id
    )
    ON CONFLICT DO NOTHING;
  END IF;

  UPDATE public.vendor_catalogue_match_requests
  SET status = 'approved', linked_universal_product_id = v_master.id,
      reviewed_by = auth.uid(), reviewed_at = now(),
      review_note = p_review_note, updated_at = now()
  WHERE id = p_request_id;

  RETURN jsonb_build_object(
    'request_id', p_request_id,
    'status', 'approved',
    'product_id', v_product_id,
    'universal_product_id', v_master.id
  );
END;
$$;

REVOKE ALL ON FUNCTION public.admin_list_vendor_catalogue_match_requests() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.admin_decide_vendor_catalogue_match_request(uuid,text,uuid,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_list_vendor_catalogue_match_requests() TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_decide_vendor_catalogue_match_request(uuid,text,uuid,text) TO authenticated;
