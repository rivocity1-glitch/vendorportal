-- Complete the universal parent -> universal variant -> vendor listing relationship.
-- Keep existing universal products and vendor listings; do not delete catalogue data.

DROP INDEX IF EXISTS public.unique_vendor_universal_product;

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
  v_variant_id uuid;
  v_variant_name text;
  v_pack_size text;
  v_unit text;
  v_variant text;
  v_packaging text;
  v_sku text;
  v_barcode text;
BEGIN
  IF auth.uid() IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.admin_users au
    WHERE au.auth_user_id = auth.uid() AND au.is_active = true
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

  SELECT * INTO v_master FROM public.universal_products WHERE id = p_universal_product_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Selected master catalogue product does not exist'; END IF;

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

  v_payload := v_request.imported_payload;
  v_variant := coalesce(nullif(trim(v_request.product_variant), ''), nullif(trim(v_master.product_variant), ''));
  v_pack_size := coalesce(nullif(trim(v_request.pack_size), ''), nullif(trim(v_payload->>'packSize'), ''), nullif(trim(v_payload->>'weight'), ''));
  v_unit := coalesce(nullif(trim(v_request.unit), ''), nullif(trim(v_master.unit), ''));
  v_packaging := coalesce(nullif(trim(v_request.packaging_type), ''), nullif(trim(v_master.packaging_type), ''));
  v_sku := nullif(trim(v_request.sku), '');
  v_barcode := nullif(trim(v_request.barcode), '');

  IF v_pack_size IS NULL AND v_variant ~* '^[0-9]+([.][0-9]+)?[[:space:]]*(ml|l|ltr|g|gm|kg|pcs?|pack|can|bottle)$' THEN
    v_pack_size := v_variant;
  END IF;
  v_variant_name := coalesce(nullif(trim(v_pack_size), ''), nullif(trim(v_variant), ''), nullif(trim(v_packaging), ''), 'Standard');

  PERFORM pg_advisory_xact_lock(hashtextextended(
    v_request.vendor_id::text || '|' || p_universal_product_id::text || '|' ||
    lower(trim(coalesce(v_pack_size,''))) || '|' || lower(trim(coalesce(v_unit,''))) || '|' ||
    lower(trim(coalesce(v_variant,''))) || '|' || lower(trim(coalesce(v_packaging,''))), 0
  ));

  SELECT id INTO v_variant_id
  FROM public.universal_product_variants
  WHERE universal_product_id = v_master.id
    AND lower(trim(coalesce(pack_size,''))) = lower(trim(coalesce(v_pack_size,'')))
    AND lower(trim(coalesce(unit,''))) = lower(trim(coalesce(v_unit,'')))
    AND lower(trim(coalesce(product_variant,''))) = lower(trim(coalesce(v_variant,'')))
    AND lower(trim(coalesce(packaging_type,''))) = lower(trim(coalesce(v_packaging,'')))
  LIMIT 1 FOR UPDATE;

  IF v_variant_id IS NULL THEN
    INSERT INTO public.universal_product_variants (
      universal_product_id, name, pack_size, unit, product_variant, packaging_type,
      sku, barcode, mrp, image_url, status, is_default
    ) VALUES (
      v_master.id, v_variant_name, v_pack_size, v_unit, v_variant, v_packaging,
      v_sku, v_barcode, coalesce(nullif(v_payload->>'mrp','')::numeric, v_master.mrp),
      v_master.image_url, 'active',
      NOT EXISTS (SELECT 1 FROM public.universal_product_variants WHERE universal_product_id=v_master.id AND is_default=true)
    ) RETURNING id INTO v_variant_id;
  ELSE
    UPDATE public.universal_product_variants
    SET name=v_variant_name, sku=coalesce(v_sku,sku), barcode=coalesce(v_barcode,barcode),
        mrp=coalesce(nullif(v_payload->>'mrp','')::numeric,mrp),
        image_url=coalesce(image_url,v_master.image_url), status='active', updated_at=now()
    WHERE id=v_variant_id;
  END IF;

  INSERT INTO public.products (
    vendor_id, universal_product_id, universal_product_variant_id, name, brand,
    description, category_id, price, cost_price, mrp, stock, image_url, status,
    barcode, sku, manufacturer, weight, unit, pack_size, product_variant,
    packaging_type, purchase_rate, selling_rate, low_stock_threshold
  ) VALUES (
    v_request.vendor_id, v_master.id, v_variant_id, v_request.vendor_product_name,
    coalesce(v_request.brand,v_master.brand), nullif(trim(v_payload->>'description'),''),
    CASE WHEN coalesce(v_payload->>'categoryId','') ~* '^[0-9a-f-]{36}$'
      THEN (v_payload->>'categoryId')::uuid ELSE v_master.category_id END,
    nullif(v_payload->>'sellingPrice','')::numeric, nullif(v_payload->>'costPrice','')::numeric,
    coalesce(nullif(v_payload->>'mrp','')::numeric,v_master.mrp),
    coalesce(nullif(v_payload->>'stock','')::integer,0),
    coalesce(v_master.image_url,nullif(v_payload->>'imageUrl','')),
    CASE WHEN coalesce(nullif(v_payload->>'sellingPrice','')::numeric,0)>0
      AND coalesce(nullif(v_payload->>'stock','')::integer,0)>0 THEN 'active' ELSE 'inactive' END,
    v_barcode,v_sku,coalesce(nullif(trim(v_payload->>'manufacturer'),''),v_master.manufacturer),
    coalesce(v_pack_size,v_master.weight),v_unit,v_pack_size,v_variant,v_packaging,
    coalesce(nullif(v_payload->>'purchaseRate','')::numeric,nullif(v_payload->>'costPrice','')::numeric),
    nullif(v_payload->>'sellingPrice','')::numeric,coalesce(nullif(v_payload->>'lowStockThreshold','')::integer,5)
  )
  ON CONFLICT (vendor_id,universal_product_variant_id)
    WHERE universal_product_variant_id IS NOT NULL
  DO UPDATE SET
    name=EXCLUDED.name, brand=coalesce(EXCLUDED.brand,public.products.brand),
    description=coalesce(EXCLUDED.description,public.products.description),
    category_id=coalesce(EXCLUDED.category_id,public.products.category_id),
    price=coalesce(EXCLUDED.price,public.products.price),
    cost_price=coalesce(EXCLUDED.cost_price,public.products.cost_price),
    mrp=coalesce(EXCLUDED.mrp,public.products.mrp), stock=EXCLUDED.stock,
    image_url=coalesce(EXCLUDED.image_url,public.products.image_url), status=EXCLUDED.status,
    barcode=coalesce(EXCLUDED.barcode,public.products.barcode), sku=coalesce(EXCLUDED.sku,public.products.sku),
    manufacturer=coalesce(EXCLUDED.manufacturer,public.products.manufacturer),
    weight=coalesce(EXCLUDED.weight,public.products.weight), unit=coalesce(EXCLUDED.unit,public.products.unit),
    pack_size=coalesce(EXCLUDED.pack_size,public.products.pack_size),
    product_variant=coalesce(EXCLUDED.product_variant,public.products.product_variant),
    packaging_type=coalesce(EXCLUDED.packaging_type,public.products.packaging_type),
    purchase_rate=coalesce(EXCLUDED.purchase_rate,public.products.purchase_rate),
    selling_rate=coalesce(EXCLUDED.selling_rate,public.products.selling_rate),
    low_stock_threshold=EXCLUDED.low_stock_threshold, updated_at=now()
  RETURNING id INTO v_product_id;

  IF nullif(trim(v_request.vendor_product_name),'') IS NOT NULL THEN
    INSERT INTO public.universal_product_aliases (universal_product_id,alias_name,alias,source)
    VALUES (v_master.id,trim(v_request.vendor_product_name),trim(v_request.vendor_product_name),'admin_approved_vendor_alias')
    ON CONFLICT DO NOTHING;
  END IF;

  UPDATE public.vendor_catalogue_match_requests
  SET status='approved', linked_universal_product_id=v_master.id,
      reviewed_by=auth.uid(), reviewed_at=now(), review_note=p_review_note, updated_at=now()
  WHERE id=p_request_id;

  RETURN jsonb_build_object('request_id',p_request_id,'status','approved',
    'product_id',v_product_id,'universal_product_id',v_master.id,
    'universal_product_variant_id',v_variant_id);
END;
$$;

REVOKE ALL ON FUNCTION public.admin_decide_vendor_catalogue_match_request(uuid,text,uuid,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_decide_vendor_catalogue_match_request(uuid,text,uuid,text) TO authenticated;
