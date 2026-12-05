-- Keep public customer product discovery working without exposing vendor PII.
DROP POLICY IF EXISTS products_customer_read ON public.products;
CREATE POLICY products_customer_read ON public.products
  FOR SELECT TO anon, authenticated
  USING (status = 'active' AND public.is_approved_vendor(vendor_id));
