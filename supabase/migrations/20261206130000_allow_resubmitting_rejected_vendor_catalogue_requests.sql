-- Allow vendors to resubmit an identical catalogue request after an admin rejection.
-- Approved requests remain locked; pending requests are refreshed in place.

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
        status = 'pending',
        reviewed_by = NULL,
        reviewed_at = NULL,
        review_note = NULL,
        linked_universal_product_id = NULL,
        updated_at = now()
    WHERE public.vendor_catalogue_match_requests.status IN ('pending', 'rejected');

    IF FOUND THEN
      v_submitted := v_submitted + 1;
    ELSE
      v_existing := v_existing + 1;
    END IF;
  END LOOP;

  RETURN jsonb_build_object(
    'submitted', v_submitted,
    'already_pending_or_approved', v_existing
  );
END;
$$;

REVOKE ALL ON FUNCTION public.submit_vendor_catalogue_match_requests(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.submit_vendor_catalogue_match_requests(jsonb) TO authenticated;
