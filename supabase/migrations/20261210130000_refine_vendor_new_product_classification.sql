-- Refine new-vs-review classification: same brand/pack alone is not a duplicate.
-- Only name-similar candidates with matching supplied identity dimensions are held.
CREATE OR REPLACE FUNCTION public.classify_vendor_import_master(
  p_name text,
  p_brand text,
  p_pack_size text,
  p_unit text,
  p_variant text,
  p_barcode text,
  p_packaging_type text
)
RETURNS TABLE (
  decision text,
  universal_product_id uuid,
  match_method text,
  potential_match_count integer
)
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
  v_method text;
  v_candidates integer := 0;
BEGIN
  IF auth.uid() IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.vendors v WHERE v.auth_user_id = auth.uid()
  ) THEN
    RAISE EXCEPTION 'Authenticated user is not linked to a vendor';
  END IF;

  SELECT r.universal_product_id, r.match_method
    INTO v_match_id, v_method
  FROM public.resolve_vendor_import_master(
    p_name, p_brand, p_pack_size, p_unit, p_variant, p_barcode, p_packaging_type
  ) r
  LIMIT 1;

  IF v_match_id IS NOT NULL THEN
    RETURN QUERY SELECT 'match'::text, v_match_id, v_method, 0;
    RETURN;
  END IF;

  IF v_barcode IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.universal_products up
    WHERE regexp_replace(coalesce(up.barcode, ''), '[[:space:]]+', '', 'g') = v_barcode
  ) THEN
    RETURN QUERY SELECT 'review'::text, NULL::uuid, NULL::text, 1;
    RETURN;
  END IF;

  IF v_brand_key = '' OR v_pack_key = '' OR v_name_key = '' THEN
    RETURN QUERY SELECT 'review'::text, NULL::uuid, NULL::text, 0;
    RETURN;
  END IF;

  -- A same-brand/same-pack record is only a possible duplicate when its name
  -- is also plausibly related. A clearly unrelated product can be created as
  -- a new shared catalogue entry rather than being trapped in review forever.
  WITH possible AS (
    SELECT up.id
    FROM public.universal_products up
    WHERE lower(trim(coalesce(up.brand, ''))) = v_brand_key
      AND public.rivocity_normalize_pack(coalesce(up.weight, up.pack_size, '')) = v_pack_key
      AND (v_unit_key = '' OR public.rivocity_normalize_uom(up.unit) = v_unit_key)
      AND (v_variant_key = '' OR public.rivocity_normalize_product_name(up.product_variant) = v_variant_key)
      AND (v_packaging_key = '' OR public.rivocity_normalize_product_name(up.packaging_type) = v_packaging_key)
      AND (
        public.similarity(public.rivocity_normalize_product_name(up.name), v_name_key) >= 0.30
        OR public.word_similarity(v_name_key, public.rivocity_normalize_product_name(up.name)) >= 0.48
      )

    UNION

    SELECT a.universal_product_id
    FROM public.universal_product_aliases a
    WHERE a.brand_normalized = v_brand_key
      AND a.pack_normalized = v_pack_key
      AND (v_unit_key = '' OR a.unit_normalized = v_unit_key)
      AND (v_variant_key = '' OR a.variant_normalized = v_variant_key)
      AND (v_packaging_key = '' OR coalesce(a.packaging_normalized, '') = v_packaging_key)
      AND (
        public.similarity(a.normalized_alias, v_name_key) >= 0.30
        OR public.word_similarity(v_name_key, a.normalized_alias) >= 0.48
      )
  )
  SELECT count(DISTINCT id)::integer INTO v_candidates FROM possible;

  IF v_candidates > 0 THEN
    RETURN QUERY SELECT 'review'::text, NULL::uuid, NULL::text, v_candidates;
  ELSE
    RETURN QUERY SELECT 'new'::text, NULL::uuid, NULL::text, 0;
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.classify_vendor_import_master(text,text,text,text,text,text,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.classify_vendor_import_master(text,text,text,text,text,text,text) TO authenticated;

-- Admin confirmation is the human gate for incomplete identities. Do not
-- require brand/pack when the administrator explicitly confirms a new product.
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
