-- Make admin approval idempotent under vendor + master-product uniqueness.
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
  v_existing public.products%ROWTYPE;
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

  PERFORM pg_advisory_xact_lock(hashtextextended(v_request.vendor_id::text || '|' || p_universal_product_id::text, 0));

  SELECT * INTO v_existing
  FROM public.products
  WHERE vendor_id = v_request.vendor_id
    AND universal_product_id = p_universal_product_id
  LIMIT 1
  FOR UPDATE;

  IF v_existing.id IS NULL THEN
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
      v_master.image_url,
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
  ELSE
    UPDATE public.products
    SET name = v_request.vendor_product_name,
        brand = coalesce(v_request.brand, v_master.brand, brand),
        description = coalesce(nullif(trim(v_payload->>'description'), ''), description),
        category_id = CASE WHEN coalesce(v_payload->>'categoryId', '') ~* '^[0-9a-f-]{36}$'
          THEN (v_payload->>'categoryId')::uuid ELSE category_id END,
        price = coalesce(v_price, price),
        cost_price = coalesce(nullif(v_payload->>'costPrice', '')::numeric, cost_price),
        mrp = coalesce(nullif(v_payload->>'mrp', '')::numeric, mrp),
        stock = v_stock,
        image_url = v_master.image_url,
        status = CASE WHEN coalesce(v_price, price, 0) > 0 AND v_stock > 0 THEN 'active' ELSE 'inactive' END,
        barcode = coalesce(v_request.barcode, barcode),
        sku = coalesce(v_request.sku, sku),
        manufacturer = coalesce(nullif(trim(v_payload->>'manufacturer'), ''), manufacturer),
        weight = coalesce(v_request.pack_size, nullif(trim(v_payload->>'weight'), ''), weight),
        pack_size = coalesce(v_request.pack_size, pack_size),
        unit = coalesce(v_request.unit, unit),
        product_variant = coalesce(v_request.product_variant, product_variant),
        packaging_type = coalesce(v_request.packaging_type, packaging_type),
        purchase_rate = coalesce(nullif(v_payload->>'purchaseRate', '')::numeric, nullif(v_payload->>'costPrice', '')::numeric, purchase_rate),
        selling_rate = coalesce(v_price, selling_rate),
        low_stock_threshold = coalesce(nullif(v_payload->>'lowStockThreshold', '')::integer, low_stock_threshold),
        updated_at = now()
    WHERE id = v_existing.id AND vendor_id = v_request.vendor_id
    RETURNING id INTO v_product_id;
  END IF;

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

REVOKE ALL ON FUNCTION public.admin_decide_vendor_catalogue_match_request(uuid,text,uuid,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_decide_vendor_catalogue_match_request(uuid,text,uuid,text) TO authenticated;
