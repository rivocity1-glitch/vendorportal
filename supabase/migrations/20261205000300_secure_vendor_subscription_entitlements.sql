-- Vendor subscription and payment-request isolation.
ALTER TABLE public.subscription_plans ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS subscription_plans_public_active_read ON public.subscription_plans;
DROP POLICY IF EXISTS subscription_plans_active_admin_all ON public.subscription_plans;
CREATE POLICY subscription_plans_public_active_read ON public.subscription_plans
  FOR SELECT TO anon, authenticated USING (is_active = true);
CREATE POLICY subscription_plans_active_admin_all ON public.subscription_plans
  FOR ALL TO authenticated
  USING (EXISTS (SELECT 1 FROM public.admin_users a WHERE a.auth_user_id = (SELECT auth.uid()) AND a.is_active = true))
  WITH CHECK (EXISTS (SELECT 1 FROM public.admin_users a WHERE a.auth_user_id = (SELECT auth.uid()) AND a.is_active = true));

ALTER TABLE public.subscriptions ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS subscriptions_vendor_select_own ON public.subscriptions;
DROP POLICY IF EXISTS subscriptions_active_admin_all ON public.subscriptions;
CREATE POLICY subscriptions_vendor_select_own ON public.subscriptions
  FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.vendors v WHERE v.id = subscriptions.vendor_id AND v.auth_user_id = (SELECT auth.uid())));
CREATE POLICY subscriptions_active_admin_all ON public.subscriptions
  FOR ALL TO authenticated
  USING (EXISTS (SELECT 1 FROM public.admin_users a WHERE a.auth_user_id = (SELECT auth.uid()) AND a.is_active = true))
  WITH CHECK (EXISTS (SELECT 1 FROM public.admin_users a WHERE a.auth_user_id = (SELECT auth.uid()) AND a.is_active = true));

ALTER TABLE public.subscription_payment_requests ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS subscription_payment_requests_vendor_select_own ON public.subscription_payment_requests;
DROP POLICY IF EXISTS subscription_payment_requests_vendor_insert_own ON public.subscription_payment_requests;
DROP POLICY IF EXISTS subscription_payment_requests_active_admin_all ON public.subscription_payment_requests;
CREATE POLICY subscription_payment_requests_vendor_select_own ON public.subscription_payment_requests
  FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.vendors v WHERE v.id = subscription_payment_requests.vendor_id AND v.auth_user_id = (SELECT auth.uid())));
CREATE POLICY subscription_payment_requests_vendor_insert_own ON public.subscription_payment_requests
  FOR INSERT TO authenticated
  WITH CHECK (
    status = 'pending' AND approved_at IS NULL
    AND EXISTS (SELECT 1 FROM public.vendors v WHERE v.id = subscription_payment_requests.vendor_id AND v.auth_user_id = (SELECT auth.uid()))
  );
CREATE POLICY subscription_payment_requests_active_admin_all ON public.subscription_payment_requests
  FOR ALL TO authenticated
  USING (EXISTS (SELECT 1 FROM public.admin_users a WHERE a.auth_user_id = (SELECT auth.uid()) AND a.is_active = true))
  WITH CHECK (EXISTS (SELECT 1 FROM public.admin_users a WHERE a.auth_user_id = (SELECT auth.uid()) AND a.is_active = true));

CREATE OR REPLACE FUNCTION public.finalize_expired_vendor_trial()
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_vendor_id uuid;
  v_free_plan public.subscription_plans%ROWTYPE;
  v_updated integer;
BEGIN
  SELECT id INTO v_vendor_id FROM public.vendors
  WHERE auth_user_id = (SELECT auth.uid()) LIMIT 1;
  IF v_vendor_id IS NULL THEN RAISE EXCEPTION 'Authenticated user is not linked to a vendor'; END IF;

  SELECT * INTO v_free_plan FROM public.subscription_plans
  WHERE lower(plan_name) = 'free' AND is_active = true
  ORDER BY updated_at DESC NULLS LAST LIMIT 1;

  UPDATE public.subscriptions
  SET plan_name = 'free',
      plan_code = coalesce(nullif(v_free_plan.plan_name, ''), 'free'),
      subscription_type = 'free',
      is_trial = false,
      commission_percent = coalesce(v_free_plan.commission_percent, 5),
      monthly_settlement_request_limit = coalesce(v_free_plan.monthly_settlement_request_limit, 3),
      max_profile_banners = coalesce(v_free_plan.max_profile_banners, 2),
      end_date = NULL,
      updated_at = now()
  WHERE vendor_id = v_vendor_id
    AND status = 'active'
    AND subscription_type = 'trial'
    AND end_date IS NOT NULL
    AND end_date <= now()
    AND trial_decision IN ('free', 'pending');

  GET DIAGNOSTICS v_updated = ROW_COUNT;
  RETURN jsonb_build_object('updated', v_updated > 0);
END;
$$;
REVOKE ALL ON FUNCTION public.finalize_expired_vendor_trial() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.finalize_expired_vendor_trial() TO authenticated;
