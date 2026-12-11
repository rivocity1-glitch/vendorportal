CREATE OR REPLACE FUNCTION public.import_vendor_product_matched(p_product jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_vendor_id uuid;
  v_universal_id uuid;
  v_validated_id uuid;
  v_product_id uuid;
  v_category_id uuid;
  v_name text;
  v_source_name text;
  v_brand text;
  v_barcode text;
  v_sku text;
  v_weight text;
  v_pack_size text;
  v_unit text;
  v_variant text;
  v_packaging text;
  v_shared_image text;
  v_price numeric;
  v_stock numeric;
  v_mrp numeric;
  v_status text;
  v_existing public.products%ROWTYPE;
  v_system_master public.universal_products%ROWTYPE;
  v_created_listing boolean := false;
BEGIN
  SELECT id INTO v_vendor_id
  FROM public.vendors
  WHERE auth_user_id = auth.uid()
  LIMIT 1;

  IF v_vendor_id IS NULL THEN
    RAISE EXCEPTION 'Authenticated user is not linked to a vendor';
  END IF;

  v_name := nullif(trim(p_product->>'name'), '');
  IF v_name IS NULL THEN
    RAISE EXCEPTION 'Product name is required';
  END IF;

  IF coalesce(p_product->>'catalogProductId', '') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    RAISE EXCEPTION 'A confirmed shared catalogue product is required before creating a vendor listing';
  END IF;

  v_universal_id := (p_product->>'catalogProductId')::uuid;
  v_source_name := coalesce(nullif(trim(p_product->>'sourceName'), ''), v_name);
  v_brand := nullif(trim(p_product->>'brand'), '');
  v_barcode := nullif(trim(p_product->>'barcode'), '');
  v_sku := nullif(trim(p_product->>'sku'), '');
  v_weight := nullif(trim(p_product->>'weight'), '');
  v_pack_size := nullif(trim(p_product->>'packSize'), '');
  v_unit := nullif(trim(p_product->>'unit'), '');
  v_variant := nullif(trim(p_product->>'productVariant'), '');
  v_packaging := nullif(trim(p_product->>'packagingType'), '');
  v_price := nullif(p_product->>'sellingPrice', '')::numeric;
  v_stock := coalesce(nullif(p_product->>'stock', '')::numeric, 0);
  v_mrp := nullif(p_product->>'mrp', '')::numeric;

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

  SELECT up.name INTO v_name
  FROM public.universal_products up
  WHERE up.id = v_universal_id;

  IF v_name IS NULL THEN
    RAISE EXCEPTION 'Selected shared catalogue product does not exist';
  END IF;

  -- Resolve the primary shared image first; fall back to the canonical image.
  SELECT coalesce(
    (
      SELECT img.image_url
      FROM public.universal_product_images img
      WHERE img.universal_product_id = v_universal_id
        AND nullif(trim(coalesce(img.image_url, '')), '') IS NOT NULL
      ORDER BY img.is_primary DESC, img.created_at ASC
      LIMIT 1
    ),
    up.image_url
  )
  INTO v_shared_image
  FROM public.universal_products up
  WHERE up.id = v_universal_id;

  v_category_id := NULL;
  IF coalesce(p_product->>'categoryId', '') ~* '^[0-9a-f-]{36}$' THEN
    BEGIN
      SELECT c.id INTO v_category_id
      FROM public.product_categories c
      JOIN public.product_categories parent ON parent.id = c.parent_id
      WHERE c.id = (p_product->>'categoryId')::uuid
        AND c.parent_id IS NOT NULL
        AND c.status = 'active'
        AND parent.status = 'active';
    EXCEPTION WHEN invalid_text_representation THEN
      v_category_id := NULL;
    END;
  END IF;

  -- Vendor listings must also point to leaf categories. If the submitted value
  -- is a department/invalid ID, inherit the canonical master's valid leaf category.
  IF v_category_id IS NULL THEN
    SELECT c.id INTO v_category_id
    FROM public.universal_products up
    JOIN public.product_categories c ON c.id = up.category_id
    JOIN public.product_categories parent ON parent.id = c.parent_id
    WHERE up.id = v_universal_id
      AND c.parent_id IS NOT NULL
      AND c.status = 'active'
      AND parent.status = 'active';
  END IF;

  IF v_category_id IS NULL THEN
    RAISE EXCEPTION 'The shared catalogue product has no active leaf category; it must be corrected before a vendor listing can be created.';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended(v_vendor_id::text || '|' || v_universal_id::text, 0));

  SELECT *
  INTO v_existing
  FROM public.products
  WHERE vendor_id = v_vendor_id
    AND universal_product_id = v_universal_id
  LIMIT 1
  FOR UPDATE;

  IF v_existing.id IS NULL AND v_sku IS NOT NULL THEN
    SELECT * INTO v_existing
    FROM public.products
    WHERE vendor_id = v_vendor_id AND sku = v_sku
    LIMIT 1
    FOR UPDATE;

    IF v_existing.id IS NOT NULL AND v_existing.universal_product_id IS DISTINCT FROM v_universal_id THEN
      RAISE EXCEPTION 'Vendor SKU % is already assigned to a different product', v_sku;
    END IF;
  END IF;

  IF v_existing.id IS NULL AND v_barcode IS NOT NULL THEN
    SELECT * INTO v_existing
    FROM public.products
    WHERE vendor_id = v_vendor_id AND barcode = v_barcode
    LIMIT 1
    FOR UPDATE;

    IF v_existing.id IS NOT NULL AND v_existing.universal_product_id IS DISTINCT FROM v_universal_id THEN
      RAISE EXCEPTION 'Barcode % is already assigned to a different product', v_barcode;
    END IF;
  END IF;

  v_status := CASE
    WHEN coalesce(v_price, v_existing.price) > 0 AND v_stock > 0 THEN 'active'
    ELSE 'inactive'
  END;

  IF v_existing.id IS NULL THEN
    INSERT INTO public.products (
      vendor_id, universal_product_id, name, brand, description, category_id,
      price, cost_price, mrp, stock, image_url, status, barcode, sku,
      manufacturer, weight, unit, pack_size, product_variant, packaging_type,
      purchase_rate, selling_rate, low_stock_threshold, batch_number,
      expiry_date, manufacturing_date, gst_rate, gst_slab, hsn_code,
      cgst, sgst, igst, ptr, pts, scheme, scheme_discount, net_rate, invoice_raw
    ) VALUES (
      v_vendor_id, v_universal_id, v_name, v_brand,
      nullif(trim(p_product->>'description'), ''), v_category_id,
      v_price, nullif(p_product->>'costPrice', '')::numeric, v_mrp,
      v_stock, v_shared_image,
      v_status, v_barcode, v_sku,
      nullif(trim(p_product->>'manufacturer'), ''),
      coalesce(v_weight, v_pack_size), v_unit, v_pack_size, v_variant, v_packaging,
      coalesce(nullif(p_product->>'purchaseRate', '')::numeric, nullif(p_product->>'costPrice', '')::numeric),
      v_price, coalesce(nullif(p_product->>'lowStockThreshold', '')::integer, 5),
      nullif(trim(p_product->>'batch'), ''),
      nullif(p_product->>'expiry', '')::date,
      nullif(coalesce(p_product->>'manufacturingDate', p_product->>'mfgDate'), '')::date,
      coalesce(nullif(p_product->>'gstRate', '')::numeric, nullif(p_product->>'gstPercent', '')::numeric),
      nullif(p_product->>'gstSlab', ''),
      nullif(p_product->>'hsnCode', ''),
      nullif(p_product->>'cgst', '')::numeric,
      nullif(p_product->>'sgst', '')::numeric,
      nullif(p_product->>'igst', '')::numeric,
      nullif(p_product->>'ptr', '')::numeric,
      nullif(p_product->>'pts', '')::numeric,
      nullif(p_product->>'scheme', ''),
      nullif(p_product->>'schemeDiscount', '')::numeric,
      nullif(p_product->>'netRate', '')::numeric,
      p_product
    )
    RETURNING id INTO v_product_id;
    v_created_listing := true;
  ELSE
    UPDATE public.products
    SET universal_product_id = v_universal_id,
        name = v_name,
        brand = coalesce(v_brand, brand),
        description = coalesce(nullif(trim(p_product->>'description'), ''), description),
        category_id = coalesce(v_category_id, category_id),
        price = coalesce(v_price, price),
        cost_price = coalesce(nullif(p_product->>'costPrice', '')::numeric, cost_price),
        mrp = coalesce(v_mrp, mrp),
        stock = v_stock,
        image_url = coalesce(v_shared_image, image_url),
        status = v_status,
        barcode = coalesce(v_barcode, barcode),
        sku = coalesce(v_sku, sku),
        manufacturer = coalesce(nullif(trim(p_product->>'manufacturer'), ''), manufacturer),
        weight = coalesce(v_weight, v_pack_size, weight),
        pack_size = coalesce(v_pack_size, pack_size),
        unit = coalesce(v_unit, unit),
        product_variant = coalesce(v_variant, product_variant),
        packaging_type = coalesce(v_packaging, packaging_type),
        purchase_rate = coalesce(nullif(p_product->>'purchaseRate', '')::numeric, nullif(p_product->>'costPrice', '')::numeric, purchase_rate),
        selling_rate = coalesce(v_price, selling_rate),
        low_stock_threshold = coalesce(nullif(p_product->>'lowStockThreshold', '')::integer, low_stock_threshold),
        batch_number = coalesce(nullif(trim(p_product->>'batch'), ''), batch_number),
        expiry_date = coalesce(nullif(p_product->>'expiry', '')::date, expiry_date),
        manufacturing_date = coalesce(nullif(coalesce(p_product->>'manufacturingDate', p_product->>'mfgDate'), '')::date, manufacturing_date),
        gst_rate = coalesce(nullif(p_product->>'gstRate', '')::numeric, nullif(p_product->>'gstPercent', '')::numeric, gst_rate),
        gst_slab = coalesce(nullif(p_product->>'gstSlab', ''), gst_slab),
        hsn_code = coalesce(nullif(p_product->>'hsnCode', ''), hsn_code),
        cgst = coalesce(nullif(p_product->>'cgst', '')::numeric, cgst),
        sgst = coalesce(nullif(p_product->>'sgst', '')::numeric, sgst),
        igst = coalesce(nullif(p_product->>'igst', '')::numeric, igst),
        ptr = coalesce(nullif(p_product->>'ptr', '')::numeric, ptr),
        pts = coalesce(nullif(p_product->>'pts', '')::numeric, pts),
        scheme = coalesce(nullif(p_product->>'scheme', ''), scheme),
        scheme_discount = coalesce(nullif(p_product->>'schemeDiscount', '')::numeric, scheme_discount),
        net_rate = coalesce(nullif(p_product->>'netRate', '')::numeric, net_rate),
        invoice_raw = p_product,
        updated_at = now()
    WHERE id = v_existing.id AND vendor_id = v_vendor_id
    RETURNING id INTO v_product_id;
  END IF;

  RETURN jsonb_build_object(
    'product_id', v_product_id,
    'universal_product_id', v_universal_id,
    'canonical_name', v_name,
    'image_url', v_shared_image,
    'created_catalogue_product', false,
    'created_vendor_listing', v_created_listing,
    'status', v_status
  );
END;
$function$
;
