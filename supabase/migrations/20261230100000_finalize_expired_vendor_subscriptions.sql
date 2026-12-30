-- Apply approved vendor renewals only when the current trial/paid term expires.
-- If no approved renewal exists, move the vendor to the no-monthly-fee plan (5% commission).
CREATE OR REPLACE FUNCTION public.finalize_expired_vendor_trial()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_vendor_id uuid;
  v_subscription public.subscriptions%ROWTYPE;
  v_next_request public.subscription_payment_requests%ROWTYPE;
  v_next_plan public.subscription_plans%ROWTYPE;
  v_free_plan public.subscription_plans%ROWTYPE;
BEGIN
  SELECT id INTO v_vendor_id
  FROM public.vendors
  WHERE auth_user_id = (SELECT auth.uid())
  LIMIT 1;

  IF v_vendor_id IS NULL THEN
    RAISE EXCEPTION 'Authenticated user is not linked to a vendor';
  END IF;

  SELECT * INTO v_subscription
  FROM public.subscriptions
  WHERE vendor_id = v_vendor_id AND status = 'active'
  ORDER BY updated_at DESC NULLS LAST
  LIMIT 1
  FOR UPDATE;

  IF NOT FOUND OR v_subscription.end_date IS NULL OR v_subscription.end_date > now() THEN
    RETURN jsonb_build_object('updated', false, 'reason', 'term_not_expired');
  END IF;

  -- Only an Admin-approved payment request can renew a paid plan.
  SELECT * INTO v_next_request
  FROM public.subscription_payment_requests
  WHERE vendor_id = v_vendor_id
    AND status = 'approved'
    AND approved_at IS NOT NULL
    AND approved_at >= coalesce(v_subscription.start_date, '-infinity'::timestamptz)
    AND lower(plan_name) <> 'free'
  ORDER BY approved_at DESC
  LIMIT 1;

  IF FOUND THEN
    SELECT * INTO v_next_plan
    FROM public.subscription_plans
    WHERE lower(plan_name) = lower(v_next_request.plan_name)
      AND is_active = true
    ORDER BY updated_at DESC NULLS LAST
    LIMIT 1;

    IF FOUND THEN
      UPDATE public.subscriptions
      SET plan_name = v_next_plan.plan_name,
          plan_code = v_next_plan.plan_name,
          subscription_type = 'paid',
          is_trial = false,
          trial_decision = CASE WHEN lower(v_next_plan.plan_name) = 'basic' THEN 'basic' ELSE trial_decision END,
          commission_percent = coalesce(v_next_plan.commission_percent, 0),
          monthly_settlement_request_limit = v_next_plan.monthly_settlement_request_limit,
          max_profile_banners = v_next_plan.max_profile_banners,
          start_date = v_subscription.end_date,
          end_date = v_subscription.end_date + interval '30 days',
          updated_at = now()
      WHERE id = v_subscription.id;

      RETURN jsonb_build_object('updated', true, 'plan', v_next_plan.plan_name, 'renewed', true);
    END IF;
  END IF;

  SELECT * INTO v_free_plan
  FROM public.subscription_plans
  WHERE lower(plan_name) = 'free' AND is_active = true
  ORDER BY updated_at DESC NULLS LAST
  LIMIT 1;

  UPDATE public.subscriptions
  SET plan_name = 'free',
      plan_code = coalesce(nullif(v_free_plan.plan_name, ''), 'free'),
      subscription_type = 'free',
      is_trial = false,
      trial_decision = 'free',
      commission_percent = coalesce(v_free_plan.commission_percent, 5),
      monthly_settlement_request_limit = coalesce(v_free_plan.monthly_settlement_request_limit, 3),
      max_profile_banners = coalesce(v_free_plan.max_profile_banners, 2),
      end_date = NULL,
      updated_at = now()
  WHERE id = v_subscription.id;

  RETURN jsonb_build_object('updated', true, 'plan', 'free', 'renewed', false);
END;
$function$;

-- Background enforcement: process every expired vendor term, even when a vendor
-- does not open the portal on the expiry date.
CREATE OR REPLACE FUNCTION public.process_expired_vendor_subscriptions()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $batch$
DECLARE
  v_subscription public.subscriptions%ROWTYPE;
  v_next_request public.subscription_payment_requests%ROWTYPE;
  v_next_plan public.subscription_plans%ROWTYPE;
  v_free_plan public.subscription_plans%ROWTYPE;
  v_updated integer := 0;
BEGIN
  SELECT * INTO v_free_plan
  FROM public.subscription_plans
  WHERE lower(plan_name) = 'free' AND is_active = true
  ORDER BY updated_at DESC NULLS LAST
  LIMIT 1;

  FOR v_subscription IN
    SELECT *
    FROM public.subscriptions
    WHERE status = 'active'
      AND end_date IS NOT NULL
      AND end_date <= now()
      AND (subscription_type = 'trial' OR lower(plan_name) = 'basic')
    FOR UPDATE
  LOOP
    SELECT * INTO v_next_request
    FROM public.subscription_payment_requests
    WHERE vendor_id = v_subscription.vendor_id
      AND status = 'approved'
      AND approved_at IS NOT NULL
      AND approved_at >= coalesce(v_subscription.start_date, '-infinity'::timestamptz)
      AND lower(plan_name) <> 'free'
    ORDER BY approved_at DESC
    LIMIT 1;

    IF FOUND THEN
      SELECT * INTO v_next_plan
      FROM public.subscription_plans
      WHERE lower(plan_name) = lower(v_next_request.plan_name)
        AND is_active = true
      ORDER BY updated_at DESC NULLS LAST
      LIMIT 1;
    END IF;

    IF v_next_plan.id IS NOT NULL THEN
      UPDATE public.subscriptions
      SET plan_name = v_next_plan.plan_name,
          plan_code = v_next_plan.plan_name,
          subscription_type = 'paid',
          is_trial = false,
          trial_decision = CASE WHEN lower(v_next_plan.plan_name) = 'basic' THEN 'basic' ELSE trial_decision END,
          commission_percent = coalesce(v_next_plan.commission_percent, 0),
          monthly_settlement_request_limit = v_next_plan.monthly_settlement_request_limit,
          max_profile_banners = v_next_plan.max_profile_banners,
          start_date = v_subscription.end_date,
          end_date = v_subscription.end_date + interval '30 days',
          updated_at = now()
      WHERE id = v_subscription.id;
    ELSE
      UPDATE public.subscriptions
      SET plan_name = 'free',
          plan_code = coalesce(nullif(v_free_plan.plan_name, ''), 'free'),
          subscription_type = 'free',
          is_trial = false,
          trial_decision = 'free',
          commission_percent = coalesce(v_free_plan.commission_percent, 5),
          monthly_settlement_request_limit = coalesce(v_free_plan.monthly_settlement_request_limit, 3),
          max_profile_banners = coalesce(v_free_plan.max_profile_banners, 2),
          end_date = NULL,
          updated_at = now()
      WHERE id = v_subscription.id;
    END IF;

    v_updated := v_updated + 1;
    v_next_plan := NULL;
    v_next_request := NULL;
  END LOOP;

  RETURN v_updated;
END;
$batch$;

REVOKE ALL ON FUNCTION public.process_expired_vendor_subscriptions() FROM PUBLIC, anon, authenticated;

DO $schedule$
DECLARE
  v_job_id bigint;
BEGIN
  SELECT jobid INTO v_job_id
  FROM cron.job
  WHERE jobname = 'rivo-expire-vendor-subscriptions'
  LIMIT 1;

  IF v_job_id IS NOT NULL THEN
    PERFORM cron.unschedule(v_job_id);
  END IF;

  PERFORM cron.schedule(
    'rivo-expire-vendor-subscriptions',
    '*/15 * * * *',
    'SELECT public.process_expired_vendor_subscriptions();'
  );
END;
$schedule$;
