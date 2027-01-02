-- Allow Smart Import to create a separate system-managed provisional catalogue SKU
-- for every unmatched product, including rows with incomplete identity fields.
-- These products are not inserted into the Admin Review queue.
DO $migration$
DECLARE
  v_def text;
  v_old text;
  v_new text;
BEGIN
  SELECT pg_get_functiondef('public.import_vendor_product(jsonb)'::regprocedure)
    INTO v_def;

  v_old := $old$ELSIF v_decision = 'new'
       OR (v_decision = 'review' AND v_brand IS NOT NULL AND v_pack IS NOT NULL AND v_barcode IS NULL) THEN$old$;
  v_new := $new$ELSIF v_decision = 'new'
       OR coalesce((p_product->>'systemPendingCatalogue')::boolean, false) THEN$new$;
  IF position(v_old in v_def) = 0 THEN
    RAISE EXCEPTION 'Could not locate the catalogue decision gate in import_vendor_product';
  END IF;
  v_def := replace(v_def, v_old, v_new);

  v_old := $old$CASE WHEN v_decision = 'review' THEN 'system_pending' ELSE 'pending' END$old$;
  v_new := $new$CASE WHEN v_decision = 'review'
                         OR coalesce((p_product->>'systemPendingCatalogue')::boolean, false)
                     THEN 'system_pending' ELSE 'pending' END$new$;
  IF position(v_old in v_def) = 0 THEN
    RAISE EXCEPTION 'Could not locate provisional catalogue review status assignment';
  END IF;
  v_def := replace(v_def, v_old, v_new);

  v_old := $old$CASE WHEN v_decision = 'review' THEN 'system_pending' ELSE 'new' END$old$;
  v_new := $new$CASE WHEN v_decision = 'review'
                         OR coalesce((p_product->>'systemPendingCatalogue')::boolean, false)
                     THEN 'system_pending' ELSE 'new' END$new$;
  IF position(v_old in v_def) = 0 THEN
    RAISE EXCEPTION 'Could not locate catalogue decision response assignment';
  END IF;
  v_def := replace(v_def, v_old, v_new);

  EXECUTE v_def;
END;
$migration$;
