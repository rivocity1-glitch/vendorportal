-- Smart Import stock is a purchase quantity delta, not a replacement balance.
-- New vendor listings start at the imported quantity; existing listings add the
-- newly imported invoice quantity to the current stock under the row lock.
DO $migration$
DECLARE
  v_definition text;
BEGIN
  v_definition := pg_get_functiondef('public.import_vendor_product_matched(jsonb)'::regprocedure);

  IF position('AND v_stock > 0 THEN' IN v_definition) = 0
     OR position('stock = v_stock,' IN v_definition) = 0 THEN
    RAISE EXCEPTION 'Expected Smart Import stock update expressions were not found; refusing to patch an unexpected function definition.';
  END IF;

  v_definition := replace(
    v_definition,
    'AND v_stock > 0 THEN',
    'AND (coalesce(v_existing.stock, 0) + v_stock) > 0 THEN'
  );

  v_definition := replace(
    v_definition,
    'stock = v_stock,',
    'stock = coalesce(v_existing.stock, 0) + v_stock,'
  );

  EXECUTE v_definition;
END;
$migration$;

COMMENT ON FUNCTION public.import_vendor_product_matched(jsonb) IS
'Imports a vendor listing against the universal catalogue. For existing listings, Smart Import stock is treated as an additive purchase quantity; for new listings it is the opening quantity.';
