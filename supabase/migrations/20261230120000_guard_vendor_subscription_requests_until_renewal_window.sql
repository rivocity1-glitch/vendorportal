create or replace function public.guard_vendor_subscription_change_request()
returns trigger
language plpgsql
security definer
set search_path = public
as $function$
declare
  v_subscription public.subscriptions%rowtype;
  v_remaining interval;
begin
  if public.is_admin() then
    return new;
  end if;

  select * into v_subscription
  from public.subscriptions
  where vendor_id = new.vendor_id and status = 'active'
  order by updated_at desc nulls last
  limit 1;

  if not found or v_subscription.end_date is null then
    return new;
  end if;

  if v_subscription.end_date <= now() then
    raise exception 'Your current subscription has expired. Refresh the portal while the automatic plan transition completes, then submit a new Basic plan request if required.';
  end if;

  v_remaining := v_subscription.end_date - now();

  if v_remaining > interval '5 days' then
    raise exception 'Subscription changes are locked until the final five days of your current term.';
  end if;

  if lower(coalesce(new.plan_name, '')) <> 'basic' then
    raise exception 'Only a Basic plan renewal can be requested during the final five days of the current term.';
  end if;

  return new;
end;
$function$;

drop trigger if exists trg_guard_vendor_subscription_change_request on public.subscription_payment_requests;
create trigger trg_guard_vendor_subscription_change_request
before insert on public.subscription_payment_requests
for each row
execute function public.guard_vendor_subscription_change_request();

revoke all on function public.guard_vendor_subscription_change_request() from public;
grant execute on function public.guard_vendor_subscription_change_request() to authenticated;
