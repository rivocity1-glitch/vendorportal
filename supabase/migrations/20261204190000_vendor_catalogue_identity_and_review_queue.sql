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
  v_parts := regexp_match(v_value, '^([0-9]+(?:[.][0-9]+)?)\\s*(ml|millilit(?:er|re)s?|l|ltr|lit(?:er|re)s?|g|gm|gms|gram(?:s)?|kg|kilogram(?:s)?)$');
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

  RETURN trim(trailing '.' from trim(trailing '0' from v_amount::text)) || v_unit;
END;
$$;

CREATE OR REPLACE FUNCTION public.rivocity_normalize_uom(p_value text)
RETURNS text
LANGUAGE sql
IMMUTABLE
PARALLEL SAFE
SET search_path = public
AS $$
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
$$;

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
      RETURN;
    ELSIF v_match_count > 1 THEN
      RETURN;
    END IF;
  END IF;

  -- Without a barcode, every identity dimension must match. Missing pack,
  -- unit, variant or packaging data is not enough to auto-link a product.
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

REVOKE ALL ON FUNCTION public.resolve_vendor_import_master(text,text,text,text,text,text,text) FROM PUBLIC;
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
    ON CONFLICT (vendor_id, request_fingerprint) DO NOTHING;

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

REVOKE ALL ON FUNCTION public.submit_vendor_catalogue_match_requests(jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.submit_vendor_catalogue_match_requests(jsonb) TO authenticated;
