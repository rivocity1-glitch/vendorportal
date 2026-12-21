create table if not exists public.vendor_inventory_integrations (
  id uuid primary key default gen_random_uuid(),
  vendor_id uuid not null references public.vendors(id) on delete cascade,
  provider text not null,
  external_shop_name text not null,
  endpoint_url text not null,
  sync_interval_seconds integer not null default 300 check (sync_interval_seconds between 60 and 86400),
  is_enabled boolean not null default false,
  last_sync_at timestamptz,
  last_sync_status text,
  last_sync_message text,
  last_feed_count integer not null default 0,
  last_imported_count integer not null default 0,
  last_review_count integer not null default 0,
  last_deactivated_count integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint vendor_inventory_integrations_vendor_provider_key unique (vendor_id, provider)
);

create index if not exists vendor_inventory_integrations_enabled_idx
  on public.vendor_inventory_integrations (provider, is_enabled);

alter table public.vendor_inventory_integrations enable row level security;
revoke all on public.vendor_inventory_integrations from anon, authenticated;
grant select on public.vendor_inventory_integrations to authenticated, service_role;

drop policy if exists vendor_inventory_integrations_owner_read
  on public.vendor_inventory_integrations;
create policy vendor_inventory_integrations_owner_read
  on public.vendor_inventory_integrations
  for select to authenticated
  using (
    exists (
      select 1 from public.vendors v
      where v.id = vendor_inventory_integrations.vendor_id
        and v.auth_user_id = (select auth.uid())
    )
    or exists (
      select 1 from public.admin_users a
      where a.auth_user_id = (select auth.uid())
        and a.is_active = true
    )
  );

create or replace function public.import_vendor_product_from_integration(
  p_vendor_id uuid,
  p_product jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_auth_user_id uuid;
  v_vendor_status text;
  v_result jsonb;
begin
  if coalesce(current_setting('request.jwt.claim.role', true), '') <> 'service_role' then
    raise exception 'Service role required';
  end if;

  select v.auth_user_id, v.status
    into v_auth_user_id, v_vendor_status
  from public.vendors v
  where v.id = p_vendor_id
  limit 1;

  if v_auth_user_id is null or v_vendor_status <> 'approved' then
    raise exception 'Approved vendor account is required';
  end if;

  perform set_config('request.jwt.claim.sub', v_auth_user_id::text, true);
  perform set_config(
    'request.jwt.claims',
    jsonb_build_object('sub', v_auth_user_id::text, 'role', 'authenticated')::text,
    true
  );
  perform set_config('request.jwt.claim.role', 'authenticated', true);

  v_result := public.import_vendor_product(p_product);
  return v_result;
end;
$$;

revoke all on function public.import_vendor_product_from_integration(uuid, jsonb)
  from public, anon, authenticated;
grant execute on function public.import_vendor_product_from_integration(uuid, jsonb)
  to service_role;

insert into public.vendor_inventory_integrations (
  vendor_id, provider, external_shop_name, endpoint_url, sync_interval_seconds, is_enabled
)
values (
  '3719ba67-0b56-4b30-8950-4a6a84009f25',
  'bb99',
  'Budget Bazaar 99 Baramati',
  'https://zmlavcudkqyhjrrxibub.supabase.co/rest/v1/rpc/bb99_partner_v81',
  300,
  false
)
on conflict (vendor_id, provider) do update
set external_shop_name = excluded.external_shop_name,
    endpoint_url = excluded.endpoint_url,
    sync_interval_seconds = excluded.sync_interval_seconds,
    updated_at = now();
