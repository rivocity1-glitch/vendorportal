-- Vendor Smart Import: match existing shared products, create only truly new identities,
-- and hold possible duplicates for admin review.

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
  v_match_id uuid;
  v_method text;
  v_brand_key text := lower(trim(coalesce(p_brand, '')));
  v_pack_key text := public.rivocity_normalize_pack(p_pack_size);
  v_unit_key text := public.rivocity_normalize_uom(p_unit);
  v_variant_key text := public.rivocity_normalize_product_name(p_variant);
  v_packaging_key text := public.rivocity_normalize_product_name(p_packaging_type);
  v_barcode text := nullif(regexp_replace(trim(coalesce(p_barcode, '')), '[[:space:]]+', '', 'g'), '');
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

  -- A barcode already present with conflicting identity is never auto-created.
  IF v_barcode IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.universal_products up
    WHERE regexp_replace(coalesce(up.barcode, ''), '[[:space:]]+', '', 'g') = v_barcode
  ) THEN
    RETURN QUERY SELECT 'review'::text, NULL::uuid, NULL::text, 1;
    RETURN;
  END IF;

  -- Without brand and pack identity, absence of a match is not proof of a new SKU.
  IF v_brand_key = '' OR v_pack_key = '' THEN
    RETURN QUERY SELECT 'review'::text, NULL::uuid, NULL::text, 0;
    RETURN;
  END IF;

  -- Same brand + pack (+ any supplied variant dimensions) means a possible
  -- duplicate/near-duplicate. Keep it for admin review instead of creating a
  -- second shared record merely because the supplier used different wording.
  SELECT count(*)::integer
    INTO v_candidates
  FROM public.universal_products up
  WHERE lower(trim(coalesce(up.brand, ''))) = v_brand_key
    AND public.rivocity_normalize_pack(coalesce(up.weight, up.pack_size, '')) = v_pack_key
    AND (v_unit_key = '' OR public.rivocity_normalize_uom(up.unit) = v_unit_key)
    AND (v_variant_key = '' OR public.rivocity_normalize_product_name(up.product_variant) = v_variant_key)
    AND (v_packaging_key = '' OR public.rivocity_normalize_product_name(up.packaging_type) = v_packaging_key);

  IF v_candidates > 0 THEN
    RETURN QUERY SELECT 'review'::text, NULL::uuid, NULL::text, v_candidates;
  ELSE
    RETURN QUERY SELECT 'new'::text, NULL::uuid, NULL::text, 0;
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.classify_vendor_import_master(text,text,text,text,text,text,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.classify_vendor_import_master(text,text,text,text,text,text,text) TO authenticated;

-- Preserve the already-secured matched-product importer and place a decision
-- gate in front of it. The existing batch RPC calls import_vendor_product(),
-- so this wrapper automatically covers CSV, XLSX and batch imports.
ALTER FUNCTION public.import_vendor_product(jsonb) RENAME TO import_vendor_product_matched;

CREATE OR REPLACE FUNCTION public.import_vendor_product(p_product jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_vendor_id uuid;
  v_source_name text;
  v_brand text;
  v_pack text;
  v_unit text;
  v_variant text;
  v_packaging text;
  v_barcode text;
  v_decision text;
  v_match_id uuid;
  v_match_method text;
  v_category_id uuid;
  v_new_id uuid;
  v_canonical_name text;
  v_result jsonb;
  v_master public.universal_products%ROWTYPE;
BEGIN
  SELECT id INTO v_vendor_id
  FROM public.vendors
  WHERE auth_user_id = auth.uid()
  LIMIT 1;

  IF v_vendor_id IS NULL THEN
    RAISE EXCEPTION 'Authenticated user is not linked to a vendor';
  END IF;

  v_source_name := coalesce(nullif(trim(p_product->>'sourceName'), ''), nullif(trim(p_product->>'name'), ''));
  v_brand := nullif(trim(p_product->>'brand'), '');
  v_pack := nullif(trim(coalesce(p_product->>'packSize', p_product->>'weight')), '');
  v_unit := nullif(trim(p_product->>'unit'), '');
  v_variant := nullif(trim(p_product->>'productVariant'), '');
  v_packaging := nullif(trim(p_product->>'packagingType'), '');
  v_barcode := nullif(trim(p_product->>'barcode'), '');

  IF v_source_name IS NULL THEN
    RAISE EXCEPTION 'Product name is required';
  END IF;

  IF nullif(trim(p_product->>'catalogProductId'), '') IS NOT NULL THEN
    -- Existing match: the legacy importer revalidates the identity in the
    -- write transaction and uses the canonical name/shared image.
    v_result := public.import_vendor_product_matched(p_product);
  ELSE
    IF coalesce((p_product->>'createCatalogueProduct')::boolean, false) IS NOT TRUE THEN
      RAISE EXCEPTION 'A verified catalogue match or explicit new-product decision is required';
    END IF;

    -- Serialize new-SKU creation across vendors for the same brand/pack identity.
    PERFORM pg_advisory_xact_lock(hashtextextended(
      concat_ws('|', lower(coalesce(v_brand, '')), public.rivocity_normalize_pack(v_pack),
        public.rivocity_normalize_uom(v_unit),
        public.rivocity_normalize_product_name(v_variant),
        public.rivocity_normalize_product_name(v_packaging)), 0
    ));

    SELECT c.decision, c.universal_product_id, c.match_method
      INTO v_decision, v_match_id, v_match_method
    FROM public.classify_vendor_import_master(
      v_source_name, v_brand, v_pack, v_unit, v_variant, v_barcode, v_packaging
    ) c
    LIMIT 1;

    IF v_decision = 'match' AND v_match_id IS NOT NULL THEN
      -- Another vendor may have created the SKU after the review screen loaded.
      v_result := public.import_vendor_product_matched(
        p_product || jsonb_build_object('catalogProductId', v_match_id::text)
      );
    ELSIF v_decision = 'review' THEN
      RAISE EXCEPTION 'Possible duplicate detected. Send this product to admin review before creating a catalogue entry';
    ELSIF v_decision = 'new' THEN
      v_category_id := NULL;
      IF coalesce(p_product->>'categoryId', '') ~* '^[0-9a-f-]{36}$' THEN
        SELECT id INTO v_category_id
        FROM public.product_categories
        WHERE id = (p_product->>'categoryId')::uuid;
      END IF;

      v_canonical_name := v_source_name;

      INSERT INTO public.universal_products (
        name, brand, category_id, barcode, manufacturer, unit, weight,
        image_url, status, created_at, updated_at, mrp, product_variant,
        pack_size, verification_status, data_review_status, packaging_type
      ) VALUES (
        v_canonical_name, v_brand, v_category_id, v_barcode,
        nullif(trim(p_product->>'manufacturer'), ''), v_unit,
        coalesce(nullif(trim(p_product->>'weight'), ''), v_pack),
        NULL, 'active', now(), now(),
        nullif(p_product->>'mrp', '')::numeric, v_variant,
        v_pack, 'pending', 'pending', v_packaging
      )
      RETURNING id INTO v_new_id;

      v_result := public.import_vendor_product_matched(
        p_product || jsonb_build_object(
          'catalogProductId', v_new_id::text,
          'name', v_canonical_name,
          'sourceName', v_source_name
        )
      );

      v_result := v_result || jsonb_build_object(
        'created_catalogue_product', true,
        'catalogue_decision', 'new'
      );
    ELSE
      RAISE EXCEPTION 'Could not classify product for catalogue import. Reprocess the row';
    END IF;
  END IF;

  -- Persist a verified supplier-entered name as an alias so the next vendor
  -- using that wording can resolve to this same universal product.
  IF v_result ? 'universal_product_id' THEN
    SELECT * INTO v_master
    FROM public.universal_products
    WHERE id = (v_result->>'universal_product_id')::uuid;

    IF FOUND
       AND public.rivocity_normalize_product_name(v_source_name)
           <> public.rivocity_normalize_product_name(v_master.name) THEN
      INSERT INTO public.universal_product_aliases (
        universal_product_id, alias, alias_name, normalized_alias,
        brand_normalized, pack_normalized, unit_normalized,
        variant_normalized, packaging_normalized, source
      )
      SELECT
        v_master.id, v_source_name, v_source_name,
        public.rivocity_normalize_product_name(v_source_name),
        lower(trim(coalesce(v_master.brand, ''))),
        public.rivocity_normalize_pack(coalesce(v_master.weight, v_master.pack_size, '')),
        public.rivocity_normalize_uom(v_master.unit),
        public.rivocity_normalize_product_name(v_master.product_variant),
        public.rivocity_normalize_product_name(v_master.packaging_type),
        'vendor_import'
      WHERE NOT EXISTS (
        SELECT 1 FROM public.universal_product_aliases a
        WHERE a.universal_product_id = v_master.id
          AND a.normalized_alias = public.rivocity_normalize_product_name(v_source_name)
      )
      ON CONFLICT DO NOTHING;
    END IF;
  END IF;

  RETURN v_result;
END;
$$;

REVOKE ALL ON FUNCTION public.import_vendor_product(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.import_vendor_product(jsonb) TO authenticated;
REVOKE ALL ON FUNCTION public.import_vendor_product_matched(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.import_vendor_product_matched(jsonb) TO authenticated;
