-- Keep Smart Import vendor listings connected to the universal family/variant model.
-- This migration is intentionally additive: the legacy batch RPC remains available
-- for existing clients while the Vendor Portal moves to the family-aware wrapper.

CREATE OR REPLACE FUNCTION public.import_vendor_products_batch_with_family(p_products jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_item jsonb;
  v_result jsonb;
  v_added integer := 0;
  v_updated integer := 0;
  v_new_catalogue integer := 0;
  v_inactive integer := 0;
  v_failed integer := 0;
  v_errors jsonb := '[]'::jsonb;
BEGIN
  IF jsonb_typeof(p_products) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'p_products must be a JSON array';
  END IF;

  IF auth.uid() IS NULL OR NOT EXISTS (
    SELECT 1
    FROM public.vendors
    WHERE auth_user_id = auth.uid()
  ) THEN
    RAISE EXCEPTION 'Authenticated user is not linked to a vendor';
  END IF;

  FOR v_item IN
    SELECT value
    FROM jsonb_array_elements(p_products) AS items(value)
  LOOP
    BEGIN
      v_result := public.import_vendor_product_with_family(v_item);

      IF coalesce((v_result->>'created_vendor_listing')::boolean, false) THEN
        v_added := v_added + 1;
      ELSE
        v_updated := v_updated + 1;
      END IF;

      IF coalesce((v_result->>'created_catalogue_product')::boolean, false) THEN
        v_new_catalogue := v_new_catalogue + 1;
      END IF;

      IF coalesce(v_result->>'status', '') = 'inactive' THEN
        v_inactive := v_inactive + 1;
      END IF;
    EXCEPTION WHEN OTHERS THEN
      v_failed := v_failed + 1;
      v_errors := v_errors || jsonb_build_array(
        jsonb_build_object(
          'name', coalesce(v_item->>'name', 'Product'),
          'error', SQLERRM
        )
      );
    END;
  END LOOP;

  RETURN jsonb_build_object(
    'added_vendor_listings', v_added,
    'updated_vendor_listings', v_updated,
    'new_shared_catalogue_products', v_new_catalogue,
    'inactive_vendor_listings', v_inactive,
    'failed', v_failed,
    'errors', v_errors
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.import_vendor_products_batch_with_family(jsonb) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.import_vendor_products_batch_with_family(jsonb) FROM anon;
GRANT EXECUTE ON FUNCTION public.import_vendor_products_batch_with_family(jsonb) TO authenticated;

-- The helper is called by the new batch wrapper and can also be used by
-- authenticated vendor tooling. The function itself validates the vendor
-- identity through import_vendor_product().
REVOKE ALL ON FUNCTION public.import_vendor_product_with_family(jsonb) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.import_vendor_product_with_family(jsonb) FROM anon;
GRANT EXECUTE ON FUNCTION public.import_vendor_product_with_family(jsonb) TO authenticated;
