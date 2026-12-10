DO $migration$
DECLARE
  v_def text;
  v_old text;
  v_new text;
  v_import_def text;
  v_import_old text;
  v_import_new text;
BEGIN
  SELECT pg_get_functiondef('public.import_vendor_product_matched(jsonb)'::regprocedure)
    INTO v_def;

  v_def := replace(
    v_def,
    '  v_existing public.products%ROWTYPE;',
    E'  v_existing public.products%ROWTYPE;\n  v_system_master public.universal_products%ROWTYPE;'
  );

  v_old := $old$
  -- Revalidate identity inside the write transaction. A caller cannot bypass
  -- the matching RPC and attach an arbitrary master product ID to a listing.
  SELECT r.universal_product_id
    INTO v_validated_id
  FROM public.resolve_vendor_import_master(
    v_source_name,
    v_brand,
    coalesce(v_pack_size, v_weight),
    v_unit,
    v_variant,
    v_barcode,
    v_packaging
  ) r
  LIMIT 1;

  IF v_validated_id IS DISTINCT FROM v_universal_id THEN
    RAISE EXCEPTION 'The supplied catalogue product does not match the verified product identity';
  END IF;
$old$;

  v_new := $new$
  -- Revalidate identity inside the write transaction. System-pending SKUs are
  -- accepted only when the referenced master row is explicitly provisional
  -- and every supplied identity attribute matches that row.
  IF coalesce(p_product->>'catalogueDecision', '') = 'system_pending' THEN
    SELECT up.* INTO v_system_master
    FROM public.universal_products up
    WHERE up.id = v_universal_id
      AND up.status = 'active'
      AND up.data_review_status = 'system_pending';

    IF NOT FOUND THEN
      RAISE EXCEPTION 'The provisional catalogue SKU is missing or is not system-pending';
    END IF;

    IF lower(trim(coalesce(v_system_master.brand, ''))) <> lower(trim(coalesce(v_brand, '')))
       OR public.rivocity_normalize_pack(coalesce(v_system_master.weight, v_system_master.pack_size, ''))
          <> public.rivocity_normalize_pack(coalesce(v_pack_size, v_weight, ''))
       OR public.rivocity_normalize_uom(v_system_master.unit)
          <> public.rivocity_normalize_uom(v_unit)
       OR public.rivocity_normalize_product_name(v_system_master.product_variant)
          <> public.rivocity_normalize_product_name(v_variant)
       OR public.rivocity_normalize_product_name(v_system_master.packaging_type)
          <> public.rivocity_normalize_product_name(v_packaging)
       OR public.rivocity_normalize_product_name(v_system_master.name)
          <> public.rivocity_normalize_product_name(v_source_name)
       OR (v_barcode IS NOT NULL AND regexp_replace(coalesce(v_system_master.barcode, ''), '[[:space:]]+', '', 'g')
          <> regexp_replace(v_barcode, '[[:space:]]+', '', 'g')) THEN
      RAISE EXCEPTION 'The provisional catalogue SKU does not match the supplied product identity';
    END IF;

    v_validated_id := v_universal_id;
  ELSE
    SELECT r.universal_product_id
      INTO v_validated_id
    FROM public.resolve_vendor_import_master(
      v_source_name,
      v_brand,
      coalesce(v_pack_size, v_weight),
      v_unit,
      v_variant,
      v_barcode,
      v_packaging
    ) r
    LIMIT 1;
  END IF;

  IF v_validated_id IS DISTINCT FROM v_universal_id THEN
    RAISE EXCEPTION 'The supplied catalogue product does not match the verified product identity';
  END IF;
$new$;

  IF position('v_system_master public.universal_products%ROWTYPE;' in v_def) = 0 THEN
    RAISE EXCEPTION 'Could not add provisional master row variable to matched importer';
  END IF;
  IF position(v_old in v_def) = 0 THEN
    RAISE EXCEPTION 'Could not find identity revalidation block in matched importer';
  END IF;
  v_def := replace(v_def, v_old, v_new);
  EXECUTE v_def;

  SELECT pg_get_functiondef('public.import_vendor_product(jsonb)'::regprocedure)
    INTO v_import_def;

  v_import_old := $old$
          'catalogProductId', v_new_id::text,
          'name', v_canonical_name,
          'sourceName', v_source_name
        )
$old$;
  v_import_new := $new$
          'catalogProductId', v_new_id::text,
          'name', v_canonical_name,
          'sourceName', v_source_name,
          'catalogueDecision', CASE WHEN v_decision = 'review' THEN 'system_pending' ELSE 'new' END
        )
$new$;

  IF position(v_import_old in v_import_def) = 0 THEN
    RAISE EXCEPTION 'Could not find new-SKU matched-import payload block';
  END IF;
  v_import_def := replace(v_import_def, v_import_old, v_import_new);
  EXECUTE v_import_def;
END;
$migration$;