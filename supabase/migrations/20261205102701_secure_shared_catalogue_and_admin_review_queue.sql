ALTER TABLE public.universal_products ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS universal_products_public_read ON public.universal_products;
DROP POLICY IF EXISTS universal_products_active_admin_all ON public.universal_products;
CREATE POLICY universal_products_public_read ON public.universal_products
  FOR SELECT TO anon, authenticated USING (true);
CREATE POLICY universal_products_active_admin_all ON public.universal_products
  FOR ALL TO authenticated
  USING (EXISTS (SELECT 1 FROM public.admin_users a WHERE a.auth_user_id = (SELECT auth.uid()) AND a.is_active = true))
  WITH CHECK (EXISTS (SELECT 1 FROM public.admin_users a WHERE a.auth_user_id = (SELECT auth.uid()) AND a.is_active = true));

-- Shared aliases are resolved server-side by the catalogue RPC. Vendors do not
-- need direct access to the alias table.
DROP POLICY IF EXISTS "Authenticated users can read catalogue aliases" ON public.universal_product_aliases;
DROP POLICY IF EXISTS "Authenticated users can read product aliases" ON public.universal_product_aliases;

-- Allow active admins to inspect and review vendor-submitted unmatched products.
DROP POLICY IF EXISTS vendor_catalogue_match_requests_active_admin_read ON public.vendor_catalogue_match_requests;
DROP POLICY IF EXISTS vendor_catalogue_match_requests_active_admin_update ON public.vendor_catalogue_match_requests;
CREATE POLICY vendor_catalogue_match_requests_active_admin_read
  ON public.vendor_catalogue_match_requests FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.admin_users a WHERE a.auth_user_id = (SELECT auth.uid()) AND a.is_active = true));
CREATE POLICY vendor_catalogue_match_requests_active_admin_update
  ON public.vendor_catalogue_match_requests FOR UPDATE TO authenticated
  USING (EXISTS (SELECT 1 FROM public.admin_users a WHERE a.auth_user_id = (SELECT auth.uid()) AND a.is_active = true))
  WITH CHECK (EXISTS (SELECT 1 FROM public.admin_users a WHERE a.auth_user_id = (SELECT auth.uid()) AND a.is_active = true));
GRANT SELECT, UPDATE ON public.vendor_catalogue_match_requests TO authenticated;
