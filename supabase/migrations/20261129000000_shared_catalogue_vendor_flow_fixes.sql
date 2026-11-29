-- Repair the shared catalogue vendor flow.
-- Adds the missing batch RPC and resolver, enforces exact pack matching,
-- preserves vendor image URLs on vendor listings, and secures gallery uploads.

CREATE SEQUENCE IF NOT EXISTS public.rivocity_product_code_seq;

CREATE TABLE IF NOT EXISTS public.universal_product_images (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  universal_product_id uuid NOT NULL REFERENCES public.universal_products(id) ON DELETE CASCADE,
  image_url text NOT NULL,
  is_primary boolean NOT NULL DEFAULT false,
  source text NOT NULL DEFAULT 'admin',
  created_by uuid NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.universal_product_images
  ADD COLUMN IF NOT EXISTS is_primary boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS source text NOT NULL DEFAULT 'admin',
  ADD COLUMN IF NOT EXISTS created_by uuid NULL,
  ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now();
CREATE INDEX IF NOT EXISTS universal_product_images_product_order_idx
  ON public.universal_product_images (universal_product_id, is_primary DESC, created_at ASC);
CREATE INDEX IF NOT EXISTS universal_product_images_product_url_idx
  ON public.universal_product_images (universal_product_id, image_url);
ALTER TABLE public.universal_product_images ENABLE ROW LEVEL SECURITY;
GRANT SELECT ON public.universal_product_images TO anon, authenticated;
GRANT INSERT, UPDATE, DELETE ON public.universal_product_images TO authenticated;
DROP POLICY IF EXISTS "Public can view shared product images" ON public.universal_product_images;
CREATE POLICY "Public can view shared product images" ON public.universal_product_images FOR SELECT TO public USING (true);
DROP POLICY IF EXISTS "Admins can insert shared product images" ON public.universal_product_images;
CREATE POLICY "Admins can insert shared product images" ON public.universal_product_images FOR INSERT TO authenticated WITH CHECK (EXISTS (SELECT 1 FROM public.admin_users au WHERE au.auth_user_id = auth.uid()));
DROP POLICY IF EXISTS "Admins can update shared product images" ON public.universal_product_images;
CREATE POLICY "Admins can update shared product images" ON public.universal_product_images FOR UPDATE TO authenticated USING (EXISTS (SELECT 1 FROM public.admin_users au WHERE au.auth_user_id = auth.uid())) WITH CHECK (EXISTS (SELECT 1 FROM public.admin_users au WHERE au.auth_user_id = auth.uid()));
DROP POLICY IF EXISTS "Admins can delete shared product images" ON public.universal_product_images;
CREATE POLICY "Admins can delete shared product images" ON public.universal_product_images FOR DELETE TO authenticated USING (EXISTS (SELECT 1 FROM public.admin_users au WHERE au.auth_user_id = auth.uid()));
DROP POLICY IF EXISTS "Vendors can add images for their own linked products" ON public.universal_product_images;
CREATE POLICY "Vendors can add images for their own linked products" ON public.universal_product_images FOR INSERT TO authenticated WITH CHECK (
  source = 'vendor' AND created_by = auth.uid()
  AND EXISTS (SELECT 1 FROM public.products p JOIN public.vendors v ON v.id = p.vendor_id
    WHERE p.universal_product_id = universal_product_images.universal_product_id AND v.auth_user_id = auth.uid()
      AND position('/object/public/product-images/vendor-products/' || v.id::text || '/' || p.id::text || '/' IN universal_product_images.image_url) > 0
      AND position(universal_product_images.image_url IN coalesce(p.image_url, '')) > 0)
);
DROP POLICY IF EXISTS "Vendors can upload their own product images" ON storage.objects;
CREATE POLICY "Vendors can upload their own product images" ON storage.objects FOR INSERT TO authenticated WITH CHECK (
  bucket_id = 'product-images' AND EXISTS (SELECT 1 FROM public.vendors v JOIN public.products p ON p.vendor_id = v.id
    WHERE v.auth_user_id = auth.uid() AND storage.objects.name LIKE 'vendor-products/' || v.id::text || '/' || p.id::text || '/%')
);

CREATE OR REPLACE FUNCTION public.import_vendor_product(p_product jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_vendor_id uuid;
  v_universal_id uuid;
  v_catalogue_id uuid;
  v_product_id uuid;
  v_category_id uuid;
  v_name text;
  v_brand text;
  v_barcode text;
  v_weight text;
  v_unit text;
  v_sku text;
  v_price numeric;
  v_stock numeric;
  v_mrp numeric;
  v_image text;
  v_status text;
  v_existing public.products%ROWTYPE;
  v_created_catalogue boolean := false;
  v_created_listing boolean := false;
BEGIN
  SELECT id INTO v_vendor_id
  FROM public.vendors
  WHERE auth_user_id = auth.uid()
  LIMIT 1;
  IF v_vendor_id IS NULL THEN
    RAISE EXCEPTION 'Authenticated user is not linked to a vendor';
  END IF;

  v_name := nullif(trim(p_product->>'name'),'');
  IF v_name IS NULL THEN RAISE EXCEPTION 'Product name is required'; END IF;
  v_brand := nullif(trim(p_product->>'brand'),'');
  v_barcode := nullif(trim(p_product->>'barcode'),'');
  v_weight := nullif(trim(coalesce(p_product->>'weight', p_product->>'packSize')), '');
  v_unit := nullif(trim(p_product->>'unit'), '');
  IF coalesce(p_product->>'catalogProductId','') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    v_catalogue_id := (p_product->>'catalogProductId')::uuid;
    IF NOT EXISTS (SELECT 1 FROM public.universal_products WHERE id = v_catalogue_id) THEN
      RAISE EXCEPTION 'Selected shared catalogue product does not exist';
    END IF;
  END IF;
  v_sku := nullif(trim(p_product->>'sku'),'');
  v_price := nullif(p_product->>'sellingPrice','')::numeric;
  v_stock := coalesce(nullif(p_product->>'stock','')::numeric, 0);
  v_mrp := nullif(p_product->>'mrp','')::numeric;
  v_image := CASE WHEN coalesce(p_product->>'imageUrl','') ~* '^https?://' THEN p_product->>'imageUrl' ELSE NULL END;

  v_category_id := null;
  IF coalesce(p_product->>'categoryId','') ~* '^[0-9a-f-]{36}$' THEN
    SELECT id INTO v_category_id FROM public.product_categories
    WHERE id = (p_product->>'categoryId')::uuid;
  END IF;

  -- Match by barcode first, then exact normalized name + brand.
  PERFORM pg_advisory_xact_lock(hashtextextended(
    coalesce(v_barcode, lower(v_name) || '|' || lower(coalesce(v_brand,''))), 0
  ));
  IF v_catalogue_id IS NOT NULL THEN
    v_universal_id := v_catalogue_id;
  END IF;
  IF v_universal_id IS NULL AND v_barcode IS NOT NULL THEN
    SELECT id INTO v_universal_id FROM public.universal_products up
    WHERE up.barcode = v_barcode
      AND lower(trim(coalesce(up.brand,''))) = lower(coalesce(v_brand,''))
      AND ((v_weight IS NULL AND nullif(trim(coalesce(up.weight, up.pack_size, '')), '') IS NULL)
        OR (v_weight IS NOT NULL AND regexp_replace(lower(trim(coalesce(up.weight, up.pack_size, ''))), '\s+', '', 'g') = regexp_replace(lower(trim(v_weight)), '\s+', '', 'g')))
      AND (v_unit IS NULL OR lower(trim(coalesce(up.unit,''))) = lower(trim(v_unit)))
    ORDER BY up.created_at LIMIT 1;
  END IF;
  IF v_universal_id IS NULL AND v_barcode IS NULL THEN
    SELECT id INTO v_universal_id FROM public.universal_products up
    WHERE lower(trim(up.name)) = lower(v_name)
      AND lower(trim(coalesce(up.brand,''))) = lower(coalesce(v_brand,''))
      AND ((v_weight IS NULL AND nullif(trim(coalesce(up.weight, up.pack_size, '')), '') IS NULL)
        OR (v_weight IS NOT NULL AND regexp_replace(lower(trim(coalesce(up.weight, up.pack_size, ''))), '\s+', '', 'g') = regexp_replace(lower(trim(v_weight)), '\s+', '', 'g')))
      AND (v_unit IS NULL OR lower(trim(coalesce(up.unit,''))) = lower(trim(v_unit)))
    ORDER BY up.created_at LIMIT 1;
  END IF;

  IF v_universal_id IS NULL THEN
    INSERT INTO public.universal_products (
      name, brand, description, category_id, barcode, manufacturer, unit,
      weight, image_url, candidate_image_url, status, product_variant, pack_size, source_catalogue_id
    ) VALUES (
      v_name, v_brand, nullif(trim(p_product->>'description'),''), v_category_id,
      v_barcode, nullif(trim(p_product->>'manufacturer'),''), nullif(trim(p_product->>'unit'),''),
      coalesce(v_weight, nullif(trim(p_product->>'weight'),'')), NULL, v_image, 'active',
      nullif(trim(p_product->>'productVariant'),''), nullif(trim(p_product->>'packSize'),''),
      'RC-P' || lpad(nextval('public.rivocity_product_code_seq')::text, 5, '0')
    ) RETURNING id INTO v_universal_id;
    v_created_catalogue := true;
  ELSE
    UPDATE public.universal_products
    SET
      category_id = coalesce(category_id, v_category_id),
      manufacturer = coalesce(nullif(trim(manufacturer),''), nullif(trim(p_product->>'manufacturer'),'')),
      description = coalesce(nullif(trim(description),''), nullif(trim(p_product->>'description'),'')),
      candidate_image_url = coalesce(nullif(trim(candidate_image_url),''), v_image),
      product_variant = coalesce(nullif(trim(product_variant),''), nullif(trim(p_product->>'productVariant'),'')),
      pack_size = coalesce(nullif(trim(pack_size),''), nullif(trim(p_product->>'packSize'),'')),
      weight = coalesce(nullif(trim(weight),''), v_weight),
      unit = coalesce(nullif(trim(unit),''), v_unit),
      updated_at = now()
    WHERE id = v_universal_id;
  END IF;

  -- Vendor-supplied image remains on the vendor listing. It is not promoted
  -- into the shared image gallery without catalogue image review.


  -- Find this vendor's existing offer to make repeat imports idempotent.
  SELECT * INTO v_existing FROM public.products
  WHERE vendor_id = v_vendor_id
    AND (
      (v_barcode IS NOT NULL AND barcode = v_barcode
        AND lower(trim(coalesce(brand,''))) = lower(coalesce(v_brand,''))
        AND ((v_weight IS NULL AND nullif(trim(coalesce(weight,'')), '') IS NULL)
          OR (v_weight IS NOT NULL AND regexp_replace(lower(trim(coalesce(weight,''))), '\s+', '', 'g') = regexp_replace(lower(trim(v_weight)), '\s+', '', 'g')))
        AND (v_unit IS NULL OR lower(trim(coalesce(unit,''))) = lower(trim(v_unit))))
      OR (v_sku IS NOT NULL AND sku = v_sku)
      OR (v_barcode IS NULL AND v_sku IS NULL
          AND lower(trim(name)) = lower(v_name)
          AND lower(trim(coalesce(brand,''))) = lower(coalesce(v_brand,''))
          AND ((v_weight IS NULL AND nullif(trim(coalesce(weight,'')), '') IS NULL)
            OR (v_weight IS NOT NULL AND regexp_replace(lower(trim(coalesce(weight,''))), '\s+', '', 'g') = regexp_replace(lower(trim(v_weight)), '\s+', '', 'g')))
          AND (v_unit IS NULL OR lower(trim(coalesce(unit,''))) = lower(trim(v_unit))))
    )
  ORDER BY created_at
  LIMIT 1;

  v_status := CASE
    WHEN coalesce(v_price, v_existing.price) IS NOT NULL
      AND coalesce(v_price, v_existing.price) > 0
      AND v_stock > 0 THEN 'active'
    ELSE 'inactive'
  END;

  IF v_existing.id IS NULL THEN
    INSERT INTO public.products (
      vendor_id, universal_product_id, name, brand, description, category_id,
      price, cost_price, mrp, stock, image_url, status, barcode, sku,
      manufacturer, weight, unit, purchase_rate, selling_rate, low_stock_threshold
    ) VALUES (
      v_vendor_id, v_universal_id, v_name, v_brand,
      nullif(trim(p_product->>'description'),''), v_category_id,
      v_price, nullif(p_product->>'costPrice','')::numeric, v_mrp, v_stock,
      coalesce(v_image, (SELECT image_url FROM public.universal_products WHERE id = v_universal_id)),
      v_status, v_barcode, v_sku, nullif(trim(p_product->>'manufacturer'),''),
      nullif(trim(p_product->>'weight'),''), nullif(trim(p_product->>'unit'),''),
      nullif(p_product->>'purchaseRate','')::numeric, v_price,
      coalesce(nullif(p_product->>'lowStockThreshold','')::integer,5)
    ) RETURNING id INTO v_product_id;
    v_created_listing := true;
  ELSE
    UPDATE public.products
    SET universal_product_id = v_universal_id,
        name = v_name,
        brand = coalesce(v_brand, brand),
        description = coalesce(nullif(trim(p_product->>'description'),''), description),
        category_id = coalesce(v_category_id, category_id),
        price = coalesce(v_price, price),
        cost_price = coalesce(nullif(p_product->>'costPrice','')::numeric, cost_price),
        mrp = coalesce(v_mrp, mrp),
        stock = v_stock,
        image_url = coalesce(image_url, v_image, (SELECT image_url FROM public.universal_products WHERE id = v_universal_id)),
        status = v_status,
        barcode = coalesce(v_barcode, barcode),
        sku = coalesce(v_sku, sku),
        manufacturer = coalesce(nullif(trim(p_product->>'manufacturer'),''), manufacturer),
        weight = coalesce(v_weight, weight),
        unit = coalesce(v_unit, unit),
        purchase_rate = coalesce(nullif(p_product->>'purchaseRate','')::numeric, purchase_rate),
        selling_rate = coalesce(v_price, selling_rate),
        updated_at = now()
    WHERE id = v_existing.id AND vendor_id = v_vendor_id
    RETURNING id INTO v_product_id;
  END IF;

  RETURN jsonb_build_object(
    'product_id', v_product_id,
    'universal_product_id', v_universal_id,
    'created_catalogue_product', v_created_catalogue,
    'created_vendor_listing', v_created_listing,
    'status', v_status
  );
END;
$$;

REVOKE ALL ON FUNCTION public.import_vendor_product(jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.import_vendor_product(jsonb) TO authenticated;


CREATE OR REPLACE FUNCTION public.resolve_product_master(p_product_id uuid)
RETURNS TABLE(universal_product_id uuid)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_vendor_id uuid; v_product public.products%ROWTYPE; v_master_id uuid;
BEGIN
  SELECT id INTO v_vendor_id FROM public.vendors WHERE auth_user_id = auth.uid() LIMIT 1;
  IF v_vendor_id IS NULL THEN RAISE EXCEPTION 'Authenticated user is not linked to a vendor'; END IF;
  SELECT * INTO v_product FROM public.products WHERE id = p_product_id AND vendor_id = v_vendor_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Product was not found for the authenticated vendor'; END IF;
  IF v_product.universal_product_id IS NOT NULL AND EXISTS (SELECT 1 FROM public.universal_products up WHERE up.id = v_product.universal_product_id) THEN
    RETURN QUERY SELECT v_product.universal_product_id; RETURN;
  END IF;
  IF nullif(trim(v_product.barcode), '') IS NOT NULL THEN
    SELECT up.id INTO v_master_id FROM public.universal_products up
    WHERE up.barcode = v_product.barcode
      AND lower(trim(coalesce(up.brand,''))) = lower(coalesce(v_product.brand,''))
      AND regexp_replace(lower(trim(coalesce(up.weight, up.pack_size, ''))), '\s+', '', 'g') = regexp_replace(lower(trim(coalesce(v_product.weight, ''))), '\s+', '', 'g')
      AND lower(trim(coalesce(up.unit,''))) = lower(trim(coalesce(v_product.unit,'')))
    ORDER BY up.created_at LIMIT 1;
  ELSE
    SELECT up.id INTO v_master_id FROM public.universal_products up
    WHERE lower(trim(up.name)) = lower(trim(v_product.name))
      AND lower(trim(coalesce(up.brand,''))) = lower(coalesce(v_product.brand,''))
      AND regexp_replace(lower(trim(coalesce(up.weight, up.pack_size, ''))), '\s+', '', 'g') = regexp_replace(lower(trim(coalesce(v_product.weight, ''))), '\s+', '', 'g')
      AND lower(trim(coalesce(up.unit,''))) = lower(trim(coalesce(v_product.unit,'')))
    ORDER BY up.created_at LIMIT 1;
  END IF;
  IF v_master_id IS NULL THEN
    INSERT INTO public.universal_products (name, brand, description, category_id, barcode, manufacturer, unit, weight, image_url, candidate_image_url, status, source_catalogue_id)
    VALUES (trim(v_product.name), nullif(trim(v_product.brand), ''), nullif(trim(v_product.description), ''), v_product.category_id,
      nullif(trim(v_product.barcode), ''), nullif(trim(v_product.manufacturer), ''), nullif(trim(v_product.unit), ''), nullif(trim(v_product.weight), ''),
      NULL, NULL, 'active', 'RC-P' || lpad(nextval('public.rivocity_product_code_seq')::text, 5, '0'))
    RETURNING id INTO v_master_id;
  END IF;
  UPDATE public.products SET universal_product_id = v_master_id, updated_at = now() WHERE id = p_product_id AND vendor_id = v_vendor_id;
  RETURN QUERY SELECT v_master_id;
END; $$;
REVOKE ALL ON FUNCTION public.resolve_product_master(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.resolve_product_master(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.import_vendor_products_batch(p_products jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_item jsonb; v_result jsonb; v_added integer := 0; v_updated integer := 0; v_new_catalogue integer := 0; v_inactive integer := 0; v_failed integer := 0; v_errors jsonb := '[]'::jsonb;
BEGIN
  IF jsonb_typeof(p_products) <> 'array' THEN RAISE EXCEPTION 'p_products must be a JSON array'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.vendors WHERE auth_user_id = auth.uid()) THEN RAISE EXCEPTION 'Authenticated user is not linked to a vendor'; END IF;
  FOR v_item IN SELECT value FROM jsonb_array_elements(p_products) AS items(value) LOOP
    BEGIN
      v_result := public.import_vendor_product(v_item);
      IF coalesce((v_result->>'created_vendor_listing')::boolean, false) THEN v_added := v_added + 1; ELSE v_updated := v_updated + 1; END IF;
      IF coalesce((v_result->>'created_catalogue_product')::boolean, false) THEN v_new_catalogue := v_new_catalogue + 1; END IF;
      IF coalesce(v_result->>'status', '') = 'inactive' THEN v_inactive := v_inactive + 1; END IF;
    EXCEPTION WHEN OTHERS THEN
      v_failed := v_failed + 1;
      v_errors := v_errors || jsonb_build_array(jsonb_build_object('name', coalesce(v_item->>'name', 'Product'), 'error', SQLERRM));
    END;
  END LOOP;
  RETURN jsonb_build_object('added_vendor_listings', v_added, 'updated_vendor_listings', v_updated, 'new_shared_catalogue_products', v_new_catalogue, 'inactive_vendor_listings', v_inactive, 'failed', v_failed, 'errors', v_errors);
END; $$;
REVOKE ALL ON FUNCTION public.import_vendor_products_batch(jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.import_vendor_products_batch(jsonb) TO authenticated;