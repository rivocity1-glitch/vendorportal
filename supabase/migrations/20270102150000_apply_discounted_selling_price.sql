-- Preserve the regular selling rate while using a vendor-entered discounted price as the live customer price.
DO $migration$
DECLARE v_definition text;
BEGIN
  SELECT pg_get_functiondef('public.import_vendor_product_matched(jsonb)'::regprocedure) INTO v_definition;
  IF position('v_price := nullif(p_product->>''sellingPrice'', '''')::numeric;' in v_definition) = 0 THEN
    RAISE EXCEPTION 'Unexpected import_vendor_product_matched definition; refusing unsafe rewrite';
  END IF;
  v_definition := replace(v_definition,
    'v_price := nullif(p_product->>''sellingPrice'', '''')::numeric;',
    'v_price := coalesce(nullif(p_product->>''discountedPrice'', '''')::numeric, nullif(p_product->>''sellingPrice'', '''')::numeric);');
  v_definition := replace(v_definition,
    'nullif(p_product->>''costPrice'', '''')::numeric), v_price, coalesce(nullif(p_product->>''lowStockThreshold'', '''')::integer, 5),',
    'nullif(p_product->>''costPrice'', '''')::numeric), nullif(p_product->>''sellingPrice'', '''')::numeric, coalesce(nullif(p_product->>''lowStockThreshold'', '''')::integer, 5),');
  v_definition := replace(v_definition,
    'selling_rate = coalesce(v_price, selling_rate),',
    'selling_rate = coalesce(nullif(p_product->>''sellingPrice'', '''')::numeric, selling_rate),');
  IF position('discountedPrice' in v_definition) = 0
     OR position('selling_rate = coalesce(nullif(p_product->>''sellingPrice''' in v_definition) = 0 THEN
    RAISE EXCEPTION 'Could not safely apply discounted price mapping';
  END IF;
  EXECUTE v_definition;
END;
$migration$;
