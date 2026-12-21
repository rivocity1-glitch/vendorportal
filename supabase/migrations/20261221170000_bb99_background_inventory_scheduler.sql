create extension if not exists pg_cron with schema pg_catalog;
create extension if not exists pg_net with schema extensions;

create or replace function private.run_bb99_inventory_sync()
returns void
language plpgsql
security definer
set search_path = private, public, vault, extensions, pg_temp
as $$
declare
  v_service_role_key text;
  v_integration record;
begin
  select decrypted_secret into v_service_role_key
  from vault.decrypted_secrets
  where name = 'rivo_service_role_key'
  order by created_at desc
  limit 1;

  if v_service_role_key is null or length(v_service_role_key) < 100 then
    raise warning 'BB99 background sync skipped: Vault secret rivo_service_role_key is not configured';
    return;
  end if;

  for v_integration in
    select vendor_id
    from public.vendor_inventory_integrations
    where provider = 'bb99'
      and is_enabled = true
  loop
    perform net.http_post(
      url := 'https://fduolwqvevmkgmicyviy.supabase.co/functions/v1/bb99-inventory-sync',
      headers := jsonb_build_object(
        'Content-Type', 'application/json',
        'Authorization', 'Bearer ' || v_service_role_key
      ),
      body := jsonb_build_object('vendor_id', v_integration.vendor_id),
      timeout_milliseconds := 60000
    );
  end loop;
end;
$$;

revoke all on function private.run_bb99_inventory_sync() from public, anon, authenticated;

select cron.unschedule(jobid)
from cron.job
where jobname = 'bb99-inventory-sync-every-5-minutes';

select cron.schedule(
  'bb99-inventory-sync-every-5-minutes',
  '*/5 * * * *',
  $$select private.run_bb99_inventory_sync();$$
);
