create or replace function public.finalize_expired_vendor_subscription()
returns jsonb
language plpgsql
security definer
set search_path = public
as $function$
declare
  v_vendor_id uuid;
  v_subscription public.subscriptions%rowtype;
  v_paid_plan public.subscription_plans%rowtype;
  v_free_plan public.subscription_plans%rowtype;
  v_renewal public.subscription_payment_requests%rowtype;
begin
  select id into v_vendor_id
  from public.vendors
  where auth_user_id = auth.uid()
  limit 1;

  if v_vendor_id is null then
    raise exception 'Authenticated user is not linked to a vendor';
  end if;

  select * into v_subscription
  from public.subscriptions
  where vendor_id = v_vendor_id and status = 'active'
  order by created_at desc
  limit 1
  for update;

  if not found or v_subscription.end_date is null or v_subscription.end_date > now() then
    return jsonb_build_object('updated', false, 'reason', 'term_not_expired');
  end if;

  -- An approved Basic payment submitted during the current term is a queued
  -- renewal. It starts only after the current trial/paid term expires.
  select * into v_renewal
  from public.subscription_payment_requests
  where vendor_id = v_vendor_id
    and lower(plan_name) = 'basic'
    and status = 'approved'
    and approved_at is not null
    and approved_at >= v_subscription.start_date
    and created_at <= v_subscription.end_date
  order by approved_at desc
  limit 1;

  if found then
    select * into v_paid_plan
    from public.subscription_plans
    where lower(plan_name) = 'basic' and is_active = true
    order by updated_at desc nulls last
    limit 1;

    if found then
      update public.subscriptions
      set plan_name = 'basic',
          plan_code = coalesce(nullif(v_paid_plan.plan_name, ''), 'basic'),
          subscription_type = 'paid',
          is_trial = false,
          trial_decision = 'basic',
          commission_percent = coalesce(v_paid_plan.commission_percent, 0),
          monthly_settlement_request_limit = v_paid_plan.monthly_settlement_request_limit,
          max_profile_banners = v_paid_plan.max_profile_banners,
          start_date = v_subscription.end_date,
          end_date = v_subscription.end_date + interval '30 days',
          updated_at = now()
      where id = v_subscription.id;

      return jsonb_build_object('updated', true, 'plan', 'basic', 'renewal_request_id', v_renewal.id);
    end if;
  end if;

  select * into v_free_plan
  from public.subscription_plans
  where lower(plan_name) = 'free' and is_active = true
  order by updated_at desc nulls last
  limit 1;

  update public.subscriptions
  set plan_name = 'free',
      plan_code = coalesce(nullif(v_free_plan.plan_name, ''), 'free'),
      subscription_type = 'free',
      is_trial = false,
      trial_decision = 'free',
      commission_percent = coalesce(v_free_plan.commission_percent, 5),
      monthly_settlement_request_limit = coalesce(v_free_plan.monthly_settlement_request_limit, 3),
      max_profile_banners = coalesce(v_free_plan.max_profile_banners, 2),
      end_date = null,
      updated_at = now()
  where id = v_subscription.id;

  return jsonb_build_object('updated', true, 'plan', 'free', 'commission_percent', coalesce(v_free_plan.commission_percent, 5));
end;
$function$;

revoke all on function public.finalize_expired_vendor_subscription() from public;
grant execute on function public.finalize_expired_vendor_subscription() to authenticated;
