-- Permit duplicate-import review to apply a negative stock correction,
-- while preventing the resulting inventory balance from going below zero.
DO $migration$
DECLARE
  v_definition text;
BEGIN
  v_definition := pg_get_functiondef('public.import_vendor_product_matched(jsonb)'::regprocedure);
  IF position('AND (coalesce(v_existing.stock, 0) + v_stock) > 0 THEN' IN v_definition) = 0 THEN
    RAISE EXCEPTION 'Expected additive Smart Import stock guard was not found; refusing to patch an unexpected function definition.';
  END IF;
  v_definition := replace(
    v_definition,
    'AND (coalesce(v_existing.stock, 0) + v_stock) > 0 THEN',
    'AND (coalesce(v_existing.stock, 0) + v_stock) >= 0 THEN'
  );
  EXECUTE v_definition;
END;
$migration$;
