-- Vendor Portal hardening: ownership RLS and atomic daily settlement batching.
-- Existing business data is preserved; policies are scoped to authenticated ownership.

CREATE OR REPLACE FUNCTION public.is_approved_vendor(p_vendor_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$ SELECT EXISTS (SELECT 1 FROM public.vendors v WHERE v.id = p_vendor_id AND v.status = 'approved'); $$;
REVOKE ALL ON FUNCTION public.is_approved_vendor(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_approved_vendor(uuid) TO anon, authenticated;

ALTER TABLE public.vendors ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS vendors_select_own ON public.vendors;
CREATE POLICY vendors_select_own ON public.vendors FOR SELECT TO authenticated
USING (auth_user_id = (SELECT auth.uid()));

ALTER TABLE public.vendor_profiles ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS vendor_profiles_owner_all ON public.vendor_profiles;
CREATE POLICY vendor_profiles_owner_all ON public.vendor_profiles FOR ALL TO authenticated
USING (EXISTS (SELECT 1 FROM public.vendors v WHERE v.id = vendor_profiles.vendor_id AND v.auth_user_id = (SELECT auth.uid())))
WITH CHECK (EXISTS (SELECT 1 FROM public.vendors v WHERE v.id = vendor_profiles.vendor_id AND v.auth_user_id = (SELECT auth.uid())));

ALTER TABLE public.inventory_history ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS inventory_history_vendor_all ON public.inventory_history;
CREATE POLICY inventory_history_vendor_all ON public.inventory_history FOR ALL TO authenticated
USING (EXISTS (SELECT 1 FROM public.vendors v WHERE v.id = inventory_history.vendor_id AND v.auth_user_id = (SELECT auth.uid())))
WITH CHECK (EXISTS (SELECT 1 FROM public.vendors v WHERE v.id = inventory_history.vendor_id AND v.auth_user_id = (SELECT auth.uid())));

ALTER TABLE public.product_imports ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS product_imports_vendor_all ON public.product_imports;
CREATE POLICY product_imports_vendor_all ON public.product_imports FOR ALL TO authenticated
USING (EXISTS (SELECT 1 FROM public.vendors v WHERE v.id = product_imports.vendor_id AND v.auth_user_id = (SELECT auth.uid())))
WITH CHECK (EXISTS (SELECT 1 FROM public.vendors v WHERE v.id = product_imports.vendor_id AND v.auth_user_id = (SELECT auth.uid())));

ALTER TABLE public.invoices ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS invoices_vendor_all ON public.invoices;
CREATE POLICY invoices_vendor_all ON public.invoices FOR ALL TO authenticated
USING (
  EXISTS (SELECT 1 FROM public.vendors v WHERE v.id = invoices.vendor_id AND v.auth_user_id = (SELECT auth.uid()))
  OR EXISTS (SELECT 1 FROM public.admin_users a WHERE a.auth_user_id = (SELECT auth.uid()) AND a.is_active = true)
)
WITH CHECK (
  EXISTS (SELECT 1 FROM public.vendors v WHERE v.id = invoices.vendor_id AND v.auth_user_id = (SELECT auth.uid()))
  OR EXISTS (SELECT 1 FROM public.admin_users a WHERE a.auth_user_id = (SELECT auth.uid()) AND a.is_active = true)
);

ALTER TABLE public.offers ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS offers_vendor_all ON public.offers;
DROP POLICY IF EXISTS offers_public_active_read ON public.offers;
CREATE POLICY offers_vendor_all ON public.offers FOR ALL TO authenticated
USING (EXISTS (SELECT 1 FROM public.vendors v WHERE v.id = offers.vendor_id AND v.auth_user_id = (SELECT auth.uid())))
WITH CHECK (EXISTS (SELECT 1 FROM public.vendors v WHERE v.id = offers.vendor_id AND v.auth_user_id = (SELECT auth.uid())));
CREATE POLICY offers_public_active_read ON public.offers FOR SELECT TO anon, authenticated
USING (is_active = true AND public.is_approved_vendor(vendor_id));

ALTER TABLE public.vendor_store_images ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS vendor_store_images_owner_all ON public.vendor_store_images;
DROP POLICY IF EXISTS vendor_store_images_public_read ON public.vendor_store_images;
CREATE POLICY vendor_store_images_owner_all ON public.vendor_store_images FOR ALL TO authenticated
USING (EXISTS (SELECT 1 FROM public.vendors v WHERE v.id = vendor_store_images.vendor_id AND v.auth_user_id = (SELECT auth.uid())))
WITH CHECK (EXISTS (SELECT 1 FROM public.vendors v WHERE v.id = vendor_store_images.vendor_id AND v.auth_user_id = (SELECT auth.uid())));
CREATE POLICY vendor_store_images_public_read ON public.vendor_store_images FOR SELECT TO anon, authenticated
USING (public.is_approved_vendor(vendor_id));

ALTER TABLE public.vendor_catalogue_match_requests ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS vendor_catalogue_match_requests_owner_read ON public.vendor_catalogue_match_requests;
CREATE POLICY vendor_catalogue_match_requests_owner_read ON public.vendor_catalogue_match_requests FOR SELECT TO authenticated
USING (EXISTS (SELECT 1 FROM public.vendors v WHERE v.id = vendor_catalogue_match_requests.vendor_id AND v.auth_user_id = (SELECT auth.uid())));
GRANT SELECT ON public.vendor_catalogue_match_requests TO authenticated;
REVOKE INSERT, UPDATE, DELETE ON public.vendor_catalogue_match_requests FROM anon, authenticated;

DROP POLICY IF EXISTS "Admin full access to vendor settlements" ON public.vendor_settlements;
DROP POLICY IF EXISTS "Admin insert vendor_settlements" ON public.vendor_settlements;
DROP POLICY IF EXISTS "Admin select vendor_settlements" ON public.vendor_settlements;
DROP POLICY IF EXISTS "Admin update vendor_settlements" ON public.vendor_settlements;
DROP POLICY IF EXISTS vendor_settlements_active_admin_all ON public.vendor_settlements;
CREATE POLICY vendor_settlements_active_admin_all ON public.vendor_settlements FOR ALL TO authenticated
USING (EXISTS (SELECT 1 FROM public.admin_users a WHERE a.auth_user_id = (SELECT auth.uid()) AND a.is_active = true))
WITH CHECK (EXISTS (SELECT 1 FROM public.admin_users a WHERE a.auth_user_id = (SELECT auth.uid()) AND a.is_active = true));

CREATE OR REPLACE FUNCTION public.request_daily_vendor_settlement()
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path = public
AS $$
DECLARE
  v_vendor_id uuid;
  v_now timestamptz := now();
  v_cutoff timestamptz;
  v_order_ids uuid[];
  v_order_count integer;
  v_amount numeric;
  v_settlement_id uuid;
BEGIN
  SELECT v.id INTO v_vendor_id FROM public.vendors v
  WHERE v.auth_user_id = (SELECT auth.uid()) LIMIT 1;
  IF v_vendor_id IS NULL THEN RAISE EXCEPTION 'Authenticated user is not linked to a vendor'; END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended(v_vendor_id::text, 0));
  v_cutoff := (((v_now AT TIME ZONE 'Asia/Kolkata')::date + time '21:00') AT TIME ZONE 'Asia/Kolkata');
  IF v_now < v_cutoff THEN RAISE EXCEPTION 'The daily settlement cutoff is 9:00 PM IST. Please try again after the cutoff.'; END IF;

  SELECT
    coalesce(array_agg(o.id ORDER BY coalesce(o.delivered_at, o.created_at)), '{}'::uuid[]),
    count(*)::integer,
    coalesce(sum(o.vendor_earning), 0)
  INTO v_order_ids, v_order_count, v_amount
  FROM public.orders o
  WHERE o.vendor_id = v_vendor_id
    AND o.order_status = 'delivered'
    AND o.settled_vendor = false
    AND coalesce(o.delivered_at, o.created_at) <= v_cutoff
    AND NOT EXISTS (
      SELECT 1 FROM public.vendor_settlements s
      WHERE s.vendor_id = v_vendor_id
        AND s.status IN ('REQUESTED', 'AVAILABLE', 'PAID')
        AND o.id = ANY(coalesce(s.order_ids, '{}'::uuid[]))
    );

  IF v_order_count = 0 OR cardinality(v_order_ids) = 0 THEN
    RETURN jsonb_build_object('created', false, 'message', 'No unpaid delivered orders are eligible for this daily settlement yet.');
  END IF;
  IF v_amount <= 0 THEN RAISE EXCEPTION 'Settlement amount must be greater than zero'; END IF;

  INSERT INTO public.vendor_settlements (vendor_id, amount, status, order_count, order_ids, created_at, request_date, remarks)
  VALUES (
    v_vendor_id, v_amount, 'REQUESTED', v_order_count, v_order_ids, v_now, v_now,
    'Daily settlement batch through 9:00 PM IST cutoff ' ||
      to_char(v_cutoff AT TIME ZONE 'Asia/Kolkata', 'DD Mon YYYY HH12:MI AM')
  )
  RETURNING id INTO v_settlement_id;

  RETURN jsonb_build_object('created', true, 'settlement_id', v_settlement_id, 'amount', v_amount, 'order_count', v_order_count, 'order_ids', to_jsonb(v_order_ids));
END;
$$;
REVOKE ALL ON FUNCTION public.request_daily_vendor_settlement() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.request_daily_vendor_settlement() TO authenticated;
