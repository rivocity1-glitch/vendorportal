create or replace function public.notify_vendor_new_order()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $function$
begin
  insert into public.notifications (
    recipient_id,
    recipient_type,
    title,
    message,
    type,
    reference_id,
    metadata,
    action_url,
    priority,
    is_read,
    created_at,
    deleted_at
  )
  select
    new.vendor_id,
    'vendor',
    'New order received',
    pg_catalog.format(
      'Order %s has been placed. Open Vendor Portal to review.',
      new.order_number
    ),
    'order',
    new.id,
    pg_catalog.jsonb_build_object(
      'order_id', new.id,
      'order_number', new.order_number
    ),
    '/',
    'high',
    false,
    pg_catalog.now(),
    null
  where not exists (
    select 1
    from public.notifications n
    where n.recipient_type = 'vendor'
      and n.type = 'order'
      and n.reference_id = new.id
      and n.deleted_at is null
  );

  return new;
end;
$function$;

drop trigger if exists trg_notify_vendor_new_order on public.orders;

create trigger trg_notify_vendor_new_order
after insert on public.orders
for each row
execute function public.notify_vendor_new_order();
