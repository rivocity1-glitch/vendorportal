CREATE OR REPLACE FUNCTION public.import_vendor_product_with_family(p_product jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_result jsonb;
  v_master_id uuid;
  v_family_id uuid;
  v_variant_id uuid;
  v_product_id uuid;
  v_vendor_id uuid;
  v_existing_variant_product_id uuid;
  v_imported_stock integer := 0;
BEGIN
  v_result := public.import_vendor_product(p_product);
  v_master_id := nullif(v_result->>'universal_product_id','')::uuid;
  v_product_id := nullif(v_result->>'product_id','')::uuid;

  UPDATE public.universal_products SET name = name WHERE id = v_master_id;

  SELECT family_id INTO v_family_id
  FROM public.universal_product_family_members
  WHERE source_universal_product_id = v_master_id;
  IF v_family_id IS NULL THEN
    RAISE EXCEPTION 'Catalogue SKU % has no product-family mapping after import', v_master_id;
  END IF;

  SELECT id INTO v_variant_id
  FROM public.universal_product_variants
  WHERE universal_product_id = v_family_id
    AND source_universal_product_id = v_master_id
    AND status = 'active'
  ORDER BY created_at DESC LIMIT 1;
  IF v_variant_id IS NULL THEN
    RAISE EXCEPTION 'Catalogue SKU % has no active family variant', v_master_id;
  END IF;

  SELECT id INTO v_vendor_id FROM public.vendors WHERE auth_user_id = auth.uid() LIMIT 1;
  SELECT id INTO v_existing_variant_product_id
  FROM public.products
  WHERE vendor_id = v_vendor_id
    AND universal_product_variant_id = v_variant_id
    AND id <> v_product_id
  LIMIT 1 FOR UPDATE;

  IF v_existing_variant_product_id IS NOT NULL THEN
    SELECT coalesce(stock, 0) INTO v_imported_stock
    FROM public.products WHERE id = v_product_id FOR UPDATE;

    UPDATE public.products
    SET stock = coalesce(stock, 0) + coalesce(v_imported_stock, 0),
        updated_at = now()
    WHERE id = v_existing_variant_product_id;

    DELETE FROM public.products WHERE id = v_product_id;
    v_product_id := v_existing_variant_product_id;
    v_result := v_result || jsonb_build_object(
      'product_id', v_product_id,
      'created_vendor_listing', false,
      'merged_into_existing_variant_listing', true
    );
  ELSE
    UPDATE public.products
    SET universal_product_family_id = v_family_id,
        universal_product_variant_id = v_variant_id,
        updated_at = now()
    WHERE id = v_product_id;
  END IF;

  RETURN v_result || jsonb_build_object(
    'universal_product_family_id', v_family_id,
    'universal_product_variant_id', v_variant_id
  );
END;
$function$;
