CREATE OR REPLACE FUNCTION public.admin_import_universal_catalogue_batch(p_rows jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_row jsonb;
  v_idx integer := 0;
  v_name text;
  v_brand text;
  v_status text;
  v_barcode text;
  v_pack text;
  v_unit text;
  v_variant text;
  v_packaging text;
  v_category_id uuid;
  v_existing public.universal_products%ROWTYPE;
  v_new_id uuid;
  v_action text;
  v_results jsonb := '[]'::jsonb;
  v_created integer := 0;
  v_existing_count integer := 0;
  v_review integer := 0;
  v_fingerprint text;
BEGIN
  IF auth.uid() IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.admin_users au
    WHERE au.auth_user_id = auth.uid() AND au.is_active = true
  ) THEN
    RAISE EXCEPTION 'Active admin access required';
  END IF;
  IF jsonb_typeof(p_rows) <> 'array' THEN
    RAISE EXCEPTION 'p_rows must be a JSON array';
  END IF;

  FOR v_row IN SELECT value FROM jsonb_array_elements(p_rows) AS rows(value)
  LOOP
    v_idx := v_idx + 1;
    v_name := nullif(trim(v_row->>'name'),'');
    IF v_name IS NULL THEN
      v_results := v_results || jsonb_build_array(jsonb_build_object('source_index',v_idx-1,'action','needs_review','reason','Product name is required'));
      v_review := v_review + 1;
      CONTINUE;
    END IF;
    v_brand := nullif(trim(v_row->>'brand'),'');
    v_status := coalesce(nullif(trim(v_row->>'status'),''),'active');
    IF v_status NOT IN ('active','inactive','archived') THEN v_status := 'active'; END IF;
    v_barcode := nullif(regexp_replace(coalesce(v_row->>'barcode',''),'[[:space:]]+','','g'),'');
    v_pack := nullif(trim(coalesce(v_row->>'pack_size',v_row->>'weight')),'');
    v_unit := nullif(trim(v_row->>'unit'),'');
    v_variant := nullif(trim(v_row->>'product_variant'),'');
    v_packaging := nullif(trim(v_row->>'packaging_type'),'');
    v_category_id := NULL;
    BEGIN
      IF nullif(trim(v_row->>'category_id'),'') IS NOT NULL THEN
        v_category_id := (v_row->>'category_id')::uuid;
      END IF;
    EXCEPTION WHEN invalid_text_representation THEN
      v_category_id := NULL;
    END;
    IF v_category_id IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM public.product_categories c
      JOIN public.product_categories p ON p.id=c.parent_id
      WHERE c.id=v_category_id AND c.parent_id IS NOT NULL AND c.status='active' AND p.status='active'
    ) THEN
      v_category_id := NULL;
    END IF;

    -- If the caller did not supply a valid leaf ID, infer only when a deterministic rule exists.
    IF v_category_id IS NULL THEN
      v_category_id := public.rivocity_resolve_leaf_category(
        concat_ws(' ',v_name,v_variant),
        nullif(trim(v_row->>'category'),'')
      );
    END IF;

    v_fingerprint := md5(concat_ws('|',
      public.rivocity_normalize_product_name(v_name),
      lower(coalesce(v_brand,'')),
      public.rivocity_normalize_pack(v_pack),
      public.rivocity_normalize_uom(v_unit),
      public.rivocity_normalize_product_name(v_variant),
      public.rivocity_normalize_product_name(v_packaging)
    ));
    PERFORM pg_advisory_xact_lock(hashtextextended(v_fingerprint,0));

    v_existing := NULL;
    IF v_barcode IS NOT NULL THEN
      SELECT * INTO v_existing
      FROM public.universal_products up
      WHERE regexp_replace(coalesce(up.barcode,''),'[[:space:]]+','','g') = v_barcode
      ORDER BY up.created_at ASC NULLS LAST, up.id
      LIMIT 1;
      IF FOUND AND (
        public.rivocity_normalize_product_name(v_existing.name) <> public.rivocity_normalize_product_name(v_name)
        OR lower(coalesce(v_existing.brand,'')) <> lower(coalesce(v_brand,''))
        OR public.rivocity_normalize_pack(coalesce(v_existing.pack_size,v_existing.weight,'')) <> public.rivocity_normalize_pack(v_pack)
        OR public.rivocity_normalize_uom(v_existing.unit) <> public.rivocity_normalize_uom(v_unit)
        OR public.rivocity_normalize_product_name(v_existing.product_variant) <> public.rivocity_normalize_product_name(v_variant)
        OR public.rivocity_normalize_product_name(v_existing.packaging_type) <> public.rivocity_normalize_product_name(v_packaging)
      ) THEN
        v_results := v_results || jsonb_build_array(jsonb_build_object('source_index',v_idx-1,'action','needs_review','reason','Barcode already belongs to a different product identity'));
        v_review := v_review + 1;
        CONTINUE;
      END IF;
    END IF;

    IF v_existing.id IS NULL THEN
      SELECT * INTO v_existing
      FROM public.universal_products up
      WHERE public.rivocity_normalize_product_name(up.name) = public.rivocity_normalize_product_name(v_name)
        AND lower(coalesce(up.brand,'')) = lower(coalesce(v_brand,''))
        AND public.rivocity_normalize_pack(coalesce(up.pack_size,up.weight,'')) = public.rivocity_normalize_pack(v_pack)
        AND public.rivocity_normalize_uom(up.unit) = public.rivocity_normalize_uom(v_unit)
        AND public.rivocity_normalize_product_name(up.product_variant) = public.rivocity_normalize_product_name(v_variant)
        AND public.rivocity_normalize_product_name(up.packaging_type) = public.rivocity_normalize_product_name(v_packaging)
      ORDER BY up.created_at ASC NULLS LAST, up.id
      LIMIT 1;
    END IF;

    IF v_existing.id IS NOT NULL THEN
      UPDATE public.universal_products up
      SET category_id = coalesce(up.category_id,v_category_id),
          manufacturer = coalesce(up.manufacturer,nullif(trim(v_row->>'manufacturer'),'')),
          description = coalesce(up.description,nullif(trim(v_row->>'description'),'')),
          updated_at = now()
      WHERE up.id = v_existing.id;
      v_action := 'existing';
      v_existing_count := v_existing_count + 1;
      v_new_id := v_existing.id;
    ELSE
      INSERT INTO public.universal_products(
        name,brand,category_id,barcode,manufacturer,weight,unit,description,
        product_variant,packaging_type,pack_size,status,data_review_status,data_review_note
      ) VALUES (
        v_name,v_brand,v_category_id,v_barcode,
        nullif(trim(v_row->>'manufacturer'),''),
        v_pack,v_unit,nullif(trim(v_row->>'description'),''),
        v_variant,v_packaging,v_pack,v_status,
        CASE WHEN v_category_id IS NULL THEN 'needs_review' ELSE NULL END,
        CASE WHEN v_category_id IS NULL THEN 'Category could not be resolved to an active leaf category during admin import.' ELSE NULL END
      ) RETURNING id INTO v_new_id;
      IF v_category_id IS NULL THEN
        v_action := 'needs_review';
        v_review := v_review + 1;
      ELSE
        v_action := 'created';
        v_created := v_created + 1;
      END IF;
    END IF;

    v_results := v_results || jsonb_build_array(jsonb_build_object(
      'source_index',v_idx-1,'action',v_action,'product_id',v_new_id,
      'name',v_name,'brand',v_brand,'category_id',v_category_id
    ));
  END LOOP;

  RETURN jsonb_build_object('created',v_created,'existing',v_existing_count,'needs_review',v_review,'results',v_results);
END;
$function$
;

CREATE OR REPLACE FUNCTION public.import_vendor_product(p_product jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
  v_source_category text;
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
    v_result := public.import_vendor_product_matched(p_product);
  ELSE
    IF coalesce((p_product->>'createCatalogueProduct')::boolean, false) IS NOT TRUE THEN
      RAISE EXCEPTION 'A verified catalogue match or explicit new-product decision is required';
    END IF;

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
      v_result := public.import_vendor_product_matched(
        p_product || jsonb_build_object('catalogProductId', v_match_id::text)
      );
    ELSIF v_decision = 'new'
       OR (v_decision = 'review' AND v_brand IS NOT NULL AND v_pack IS NOT NULL AND v_barcode IS NULL) THEN
      v_category_id := NULL;
      v_source_category := NULL;
      IF coalesce(p_product->>'categoryId', '') ~* '^[0-9a-f-]{36}$' THEN
        BEGIN
          SELECT c.name INTO v_source_category
          FROM public.product_categories c
          WHERE c.id = (p_product->>'categoryId')::uuid;

          SELECT c.id INTO v_category_id
          FROM public.product_categories c
          JOIN public.product_categories parent ON parent.id = c.parent_id
          WHERE c.id = (p_product->>'categoryId')::uuid
            AND c.parent_id IS NOT NULL
            AND c.status = 'active'
            AND parent.status = 'active';
        EXCEPTION WHEN invalid_text_representation THEN
          v_category_id := NULL;
          v_source_category := NULL;
        END;
      END IF;

      IF v_category_id IS NULL THEN
        v_category_id := public.rivocity_resolve_leaf_category(concat_ws(' ',v_source_name,v_variant), v_source_category);
      END IF;

      IF v_category_id IS NULL THEN
        RAISE EXCEPTION 'Cannot create a shared catalogue product without an active leaf category. Select a product category or correct the product name so Rivo can classify it.';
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
        v_pack, 'pending',
        CASE WHEN v_decision = 'review' THEN 'system_pending' ELSE 'pending' END,
        v_packaging
      )
      RETURNING id INTO v_new_id;

      v_result := public.import_vendor_product_matched(
        p_product || jsonb_build_object(
          'catalogProductId', v_new_id::text,
          'name', v_canonical_name,
          'sourceName', v_source_name,
          'catalogueDecision', CASE WHEN v_decision = 'review' THEN 'system_pending' ELSE 'new' END
        )
      );

      v_result := v_result || jsonb_build_object(
        'created_catalogue_product', true,
        'catalogue_decision', CASE WHEN v_decision = 'review' THEN 'system_pending' ELSE 'new' END
      );
    ELSIF v_decision = 'review' THEN
      RAISE EXCEPTION 'Product identity is incomplete or barcode-conflicted. Add a brand and pack size, or correct the barcode before import.';
    ELSE
      RAISE EXCEPTION 'Could not classify product for catalogue import. Reprocess the row';
    END IF;
  END IF;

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
$function$
;
