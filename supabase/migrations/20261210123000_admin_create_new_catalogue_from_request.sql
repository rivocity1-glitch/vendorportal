-- Admin can confirm that an ambiguous vendor request is genuinely new,
-- create its shared catalogue record, and link the vendor listing atomically.

CREATE OR REPLACE FUNCTION public.admin_create_vendor_catalogue_product_from_request(
  p_request_id uuid,
  p_review_note text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_request public.vendor_catalogue_match_requests%ROWTYPE;
  v_payload jsonb;
  v_category_id uuid;
  v_new_id uuid;
  v_result jsonb;
  v_brand text;
  v_pack text;
  v_unit text;
  v_variant text;
  v_packaging text;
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

  v_payload := v_request.imported_payload;
  v_brand := nullif(trim(v_request.brand), '');
  v_pack := nullif(trim(v_request.pack_size), '');
  v_unit := nullif(trim(v_request.unit), '');
  v_variant := nullif(trim(v_request.product_variant), '');
  v_packaging := nullif(trim(v_request.packaging_type), '');

  -- Do not create an exact duplicate if the catalogue changed after the
  -- request entered the review queue.
  IF EXISTS (
    SELECT 1
    FROM public.universal_products up
    WHERE public.rivocity_normalize_product_name(up.name)
            = public.rivocity_normalize_product_name(v_request.vendor_product_name)
      AND lower(trim(coalesce(up.brand, ''))) = lower(coalesce(v_brand, ''))
      AND public.rivocity_normalize_pack(coalesce(up.weight, up.pack_size, ''))
            = public.rivocity_normalize_pack(v_pack)
      AND public.rivocity_normalize_uom(up.unit) = public.rivocity_normalize_uom(v_unit)
      AND public.rivocity_normalize_product_name(up.product_variant)
            = public.rivocity_normalize_product_name(v_variant)
      AND public.rivocity_normalize_product_name(up.packaging_type)
            = public.rivocity_normalize_product_name(v_packaging)
  ) THEN
    RAISE EXCEPTION 'An exact shared catalogue product already exists. Link the vendor request to that product instead';
  END IF;

  IF nullif(trim(v_request.barcode), '') IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.universal_products up
    WHERE regexp_replace(coalesce(up.barcode, ''), '[[:space:]]+', '', 'g')
        = regexp_replace(v_request.barcode, '[[:space:]]+', '', 'g')
  ) THEN
    RAISE EXCEPTION 'This barcode already exists in the shared catalogue. Review and link the existing product';
  END IF;

  IF coalesce(v_request.vendor_product_name, '') = '' THEN
    RAISE EXCEPTION 'Vendor product name is required to create a new catalogue product';
  END IF;

  IF coalesce(v_brand, '') = '' OR coalesce(v_pack, '') = '' THEN
    RAISE EXCEPTION 'Brand and pack size are required before creating a shared catalogue product';
  END IF;

  IF coalesce(v_payload->>'categoryId', '') ~* '^[0-9a-f-]{36}$' THEN
    SELECT id INTO v_category_id
    FROM public.product_categories
    WHERE id = (v_payload->>'categoryId')::uuid;
  END IF;

  INSERT INTO public.universal_products (
    name, brand, category_id, barcode, manufacturer, unit, weight,
    image_url, status, created_at, updated_at, mrp, product_variant,
    pack_size, verification_status, data_review_status, packaging_type
  ) VALUES (
    v_request.vendor_product_name, v_brand, v_category_id,
    nullif(trim(v_request.barcode), ''),
    nullif(trim(v_payload->>'manufacturer'), ''),
    v_unit, coalesce(v_pack, nullif(trim(v_payload->>'weight'), '')),
    NULL, 'active', now(), now(),
    nullif(v_payload->>'mrp', '')::numeric, v_variant, v_pack,
    'pending', 'pending', v_packaging
  )
  RETURNING id INTO v_new_id;

  -- Reuse the established admin approval path to create the vendor listing,
  -- save the supplier name as an alias, and close the request in this transaction.
  v_result := public.admin_decide_vendor_catalogue_match_request(
    p_request_id,
    'approve',
    v_new_id,
    coalesce(nullif(trim(p_review_note), ''), 'Admin confirmed this is a new shared catalogue product')
  );

  RETURN v_result || jsonb_build_object('created_catalogue_product', true);
END;
$$;

REVOKE ALL ON FUNCTION public.admin_create_vendor_catalogue_product_from_request(uuid,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_create_vendor_catalogue_product_from_request(uuid,text) TO authenticated;
