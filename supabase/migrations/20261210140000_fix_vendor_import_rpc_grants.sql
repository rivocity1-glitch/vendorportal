-- Ensure authenticated vendors can submit ambiguous products for Admin review.
-- The RPC validates auth.uid() against public.vendors internally.
REVOKE ALL ON FUNCTION public.submit_vendor_catalogue_match_requests(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.submit_vendor_catalogue_match_requests(jsonb) TO authenticated, service_role;

-- Batch imports are vendor-only; remove the unnecessary anonymous EXECUTE grant.
REVOKE ALL ON FUNCTION public.import_vendor_products_batch(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.import_vendor_products_batch(jsonb) TO authenticated, service_role;
