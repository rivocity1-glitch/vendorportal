-- Isolated activation of vendor compliance tracking.
-- Deliberately excludes all support-ticket message, ticket, and ticket-attachment
-- policy/function changes from 20261228170000_vendor_help_compliance_system.sql.

create schema if not exists private;
revoke all on schema private from public, anon, authenticated;
grant usage on schema private to service_role;

-- Private compliance document storage. Does not alter ticket-attachments.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'vendor-compliance-documents',
  'vendor-compliance-documents',
  false,
  10485760,
  array['application/pdf', 'image/jpeg', 'image/png', 'image/webp']
)
on conflict (id) do update
set public = false,
    file_size_limit = 10485760,
    allowed_mime_types = array['application/pdf', 'image/jpeg', 'image/png', 'image/webp'];

drop policy if exists "Vendors read own compliance files" on storage.objects;
create policy "Vendors read own compliance files"
on storage.objects for select to authenticated
using (
  bucket_id = 'vendor-compliance-documents'
  and cardinality(storage.foldername(name)) = 1
  and (
    exists (select 1 from public.vendors v
      where v.auth_user_id = (select auth.uid())
        and (storage.foldername(name))[1] = v.id::text)
    or public.is_admin()
  )
);

drop policy if exists "Vendors upload own compliance files" on storage.objects;
create policy "Vendors upload own compliance files"
on storage.objects for insert to authenticated
with check (
  bucket_id = 'vendor-compliance-documents'
  and cardinality(storage.foldername(name)) = 1
  and exists (select 1 from public.vendors v
    where v.auth_user_id = (select auth.uid())
      and (storage.foldername(name))[1] = v.id::text)
);

drop policy if exists "Vendors update own compliance files" on storage.objects;
create policy "Vendors update own compliance files"
on storage.objects for update to authenticated
using (
  bucket_id = 'vendor-compliance-documents'
  and cardinality(storage.foldername(name)) = 1
  and exists (select 1 from public.vendors v
    where v.auth_user_id = (select auth.uid())
      and (storage.foldername(name))[1] = v.id::text)
)
with check (
  bucket_id = 'vendor-compliance-documents'
  and cardinality(storage.foldername(name)) = 1
  and exists (select 1 from public.vendors v
    where v.auth_user_id = (select auth.uid())
      and (storage.foldername(name))[1] = v.id::text)
);

drop policy if exists "Vendors delete own compliance files" on storage.objects;
create policy "Vendors delete own compliance files"
on storage.objects for delete to authenticated
using (
  bucket_id = 'vendor-compliance-documents'
  and cardinality(storage.foldername(name)) = 1
  and (
    exists (select 1 from public.vendors v
      where v.auth_user_id = (select auth.uid())
        and (storage.foldername(name))[1] = v.id::text)
    or public.is_admin()
  )
);

create table if not exists public.vendor_compliance_documents (
  id uuid primary key default gen_random_uuid(),
  vendor_id uuid not null references public.vendors(id) on delete cascade,
  document_type text not null check (document_type in (
    'gstin','fssai','drug_license_20','drug_license_20c',
    'drug_license_21','drug_license_21c','business_registration',
    'pan','medical_certificate','other'
  )),
  document_number text,
  storage_path text,
  original_filename text,
  mime_type text,
  file_size_bytes integer check (file_size_bytes is null or (file_size_bytes > 0 and file_size_bytes <= 10485760)),
  is_sensitive boolean not null default false,
  is_required boolean not null default false,
  status text not null default 'not_submitted' check (status in (
    'not_required','not_submitted','submitted','under_review',
    'verified','rejected','expired','action_required'
  )),
  gst_registration_status text check (gst_registration_status is null or gst_registration_status in (
    'registered','unregistered','composition','active','inactive','cancelled'
  )),
  issue_date date,
  expiry_date date,
  submitted_at timestamptz,
  verified_at timestamptz,
  verified_by uuid references auth.users(id) on delete set null,
  rejection_reason text,
  reviewer_notes text,
  verification_provider text,
  verification_metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint vendor_compliance_documents_vendor_type_key unique (vendor_id, document_type)
);

create index if not exists vendor_compliance_documents_vendor_idx
  on public.vendor_compliance_documents (vendor_id, status);
alter table public.vendor_compliance_documents enable row level security;
revoke all on public.vendor_compliance_documents from anon;
grant select, insert, update on public.vendor_compliance_documents to authenticated;
grant all on public.vendor_compliance_documents to service_role;

drop policy if exists vendor_compliance_owner_select on public.vendor_compliance_documents;
create policy vendor_compliance_owner_select on public.vendor_compliance_documents
for select to authenticated using (
  exists (select 1 from public.vendors v
    where v.id = vendor_compliance_documents.vendor_id
      and v.auth_user_id = (select auth.uid()))
);

drop policy if exists vendor_compliance_owner_insert on public.vendor_compliance_documents;
create policy vendor_compliance_owner_insert on public.vendor_compliance_documents
for insert to authenticated with check (
  status in ('not_required','not_submitted','submitted')
  and verified_at is null and verified_by is null
  and exists (select 1 from public.vendors v
    where v.id = vendor_compliance_documents.vendor_id
      and v.auth_user_id = (select auth.uid()))
);

drop policy if exists vendor_compliance_owner_update on public.vendor_compliance_documents;
create policy vendor_compliance_owner_update on public.vendor_compliance_documents
for update to authenticated using (
  exists (select 1 from public.vendors v
    where v.id = vendor_compliance_documents.vendor_id
      and v.auth_user_id = (select auth.uid()))
)
with check (
  status in ('not_required','not_submitted','submitted')
  and verified_at is null and verified_by is null
  and exists (select 1 from public.vendors v
    where v.id = vendor_compliance_documents.vendor_id
      and v.auth_user_id = (select auth.uid()))
);

drop policy if exists vendor_compliance_admin_all on public.vendor_compliance_documents;
create policy vendor_compliance_admin_all on public.vendor_compliance_documents
for all to authenticated using (public.is_admin()) with check (public.is_admin());

create or replace function private.guard_vendor_compliance_mutation()
returns trigger language plpgsql security definer set search_path = ''
as $function$
begin
  new.updated_at := pg_catalog.now();
  if new.document_type = 'medical_certificate' then new.is_sensitive := true; end if;
  if not public.is_admin()
     and coalesce(pg_catalog.current_setting('request.jwt.claim.role', true), '') <> 'service_role' then
    if new.gst_registration_status in ('active','inactive','cancelled') then
      new.gst_registration_status := 'registered';
    end if;
    if tg_op = 'INSERT' then
      new.verified_at := null; new.verified_by := null;
      new.reviewer_notes := null; new.rejection_reason := null;
      new.verification_provider := null; new.verification_metadata := '{}'::jsonb;
      if new.status = 'submitted' then new.submitted_at := coalesce(new.submitted_at, pg_catalog.now()); end if;
    elsif tg_op = 'UPDATE' then
      new.vendor_id := old.vendor_id; new.document_type := old.document_type;
      new.is_required := old.is_required;
      new.verified_at := null; new.verified_by := null;
      new.reviewer_notes := old.reviewer_notes;
      new.rejection_reason := case when new.status = 'submitted' then null else old.rejection_reason end;
      new.verification_provider := null; new.verification_metadata := old.verification_metadata;
      if new.status = 'submitted' and old.status is distinct from 'submitted' then
        new.submitted_at := pg_catalog.now();
      end if;
    end if;
  end if;
  return new;
end;
$function$;
revoke all on function private.guard_vendor_compliance_mutation() from public, anon, authenticated;
drop trigger if exists trg_guard_vendor_compliance_mutation on public.vendor_compliance_documents;
create trigger trg_guard_vendor_compliance_mutation
before insert or update on public.vendor_compliance_documents
for each row execute function private.guard_vendor_compliance_mutation();

create table if not exists public.vendor_compliance_events (
  id uuid primary key default gen_random_uuid(),
  document_id uuid references public.vendor_compliance_documents(id) on delete cascade,
  vendor_id uuid not null references public.vendors(id) on delete cascade,
  document_type text not null,
  previous_status text,
  new_status text not null,
  actor_auth_id uuid references auth.users(id) on delete set null,
  note text,
  created_at timestamptz not null default now()
);
create index if not exists vendor_compliance_events_vendor_idx
  on public.vendor_compliance_events (vendor_id, created_at desc);
alter table public.vendor_compliance_events enable row level security;
revoke all on public.vendor_compliance_events from anon;
grant select on public.vendor_compliance_events to authenticated;
grant all on public.vendor_compliance_events to service_role;

drop policy if exists vendor_compliance_events_owner_select on public.vendor_compliance_events;
create policy vendor_compliance_events_owner_select on public.vendor_compliance_events
for select to authenticated using (
  exists (select 1 from public.vendors v
    where v.id = vendor_compliance_events.vendor_id
      and v.auth_user_id = (select auth.uid()))
);
drop policy if exists vendor_compliance_events_admin_all on public.vendor_compliance_events;
create policy vendor_compliance_events_admin_all on public.vendor_compliance_events
for all to authenticated using (public.is_admin()) with check (public.is_admin());

create or replace function private.log_vendor_compliance_event()
returns trigger language plpgsql security definer set search_path = ''
as $function$
begin
  if tg_op = 'INSERT' or new.status is distinct from old.status then
    insert into public.vendor_compliance_events (
      document_id,vendor_id,document_type,previous_status,new_status,actor_auth_id,note
    ) values (
      new.id,new.vendor_id,new.document_type,
      case when tg_op = 'UPDATE' then old.status else null end,
      new.status,auth.uid(),
      case when new.status = 'rejected' then new.rejection_reason else null end
    );
  end if;
  return new;
end;
$function$;
revoke all on function private.log_vendor_compliance_event() from public, anon, authenticated;
drop trigger if exists trg_log_vendor_compliance_event on public.vendor_compliance_documents;
create trigger trg_log_vendor_compliance_event
after insert or update on public.vendor_compliance_documents
for each row execute function private.log_vendor_compliance_event();

create table if not exists public.vendor_gst_reports (
  id uuid primary key default gen_random_uuid(),
  vendor_id uuid not null references public.vendors(id) on delete cascade,
  report_type text not null check (report_type in ('gstr1_prep','gstr3b_prep','gstr2b_recon','sales_summary')),
  period_start date not null,
  period_end date not null,
  filing_status text not null default 'draft' check (filing_status in (
    'draft','ready_for_ca','exported','submitted_external','filed_external'
  )),
  summary_totals jsonb not null default '{}'::jsonb,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.vendor_gst_reports enable row level security;
revoke all on public.vendor_gst_reports from anon;
grant select, insert on public.vendor_gst_reports to authenticated;
grant all on public.vendor_gst_reports to service_role;
drop policy if exists vendor_gst_reports_owner_select on public.vendor_gst_reports;
create policy vendor_gst_reports_owner_select on public.vendor_gst_reports
for select to authenticated using (
  exists (select 1 from public.vendors v
    where v.id = vendor_gst_reports.vendor_id
      and v.auth_user_id = (select auth.uid()))
);
drop policy if exists vendor_gst_reports_owner_insert on public.vendor_gst_reports;
create policy vendor_gst_reports_owner_insert on public.vendor_gst_reports
for insert to authenticated with check (
  filing_status in ('draft','ready_for_ca','exported')
  and exists (select 1 from public.vendors v
    where v.id = vendor_gst_reports.vendor_id
      and v.auth_user_id = (select auth.uid()))
);
drop policy if exists vendor_gst_reports_admin_all on public.vendor_gst_reports;
create policy vendor_gst_reports_admin_all on public.vendor_gst_reports
for all to authenticated using (public.is_admin()) with check (public.is_admin());

-- Short-lived SSO handoff storage. The table is private and inaccessible to clients.
create table if not exists private.vendor_sso_handoffs (
  id uuid primary key default gen_random_uuid(),
  code_hash text not null unique check (code_hash ~ '^[0-9a-f]{64}$'),
  auth_user_id uuid not null references auth.users(id) on delete cascade,
  vendor_id uuid not null references public.vendors(id) on delete cascade,
  destination text not null default '/vendor/verification'
    check (destination in ('/vendor/verification')),
  expires_at timestamptz not null,
  consumed_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists vendor_sso_handoffs_expires_idx on private.vendor_sso_handoffs (expires_at);
alter table private.vendor_sso_handoffs enable row level security;
revoke all on private.vendor_sso_handoffs from public, anon, authenticated;
grant all on private.vendor_sso_handoffs to service_role;

create or replace function private.cleanup_expired_vendor_sso_handoffs()
returns integer language plpgsql security definer set search_path = ''
as $function$
declare v_deleted integer;
begin
  delete from private.vendor_sso_handoffs
  where expires_at < pg_catalog.now() - interval '15 minutes'
     or (consumed_at is not null and consumed_at < pg_catalog.now() - interval '15 minutes');
  get diagnostics v_deleted = row_count;
  return v_deleted;
end;
$function$;
revoke all on function private.cleanup_expired_vendor_sso_handoffs() from public, anon, authenticated;
grant execute on function private.cleanup_expired_vendor_sso_handoffs() to service_role;
