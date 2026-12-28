-- Rollback script for 20261228170000_vendor_help_compliance_system.sql
-- Removes ONLY objects created by the Vendor Help Center & Central Compliance System migration.
-- Preserves ALL existing vendor, profile, support ticket, message, order, invoice, and settlement data.
-- Explicitly does NOT touch:
--   - private.bb99_scheduler_auth
--   - rls_audit.baselines
--   - rls_audit.rollback_scripts
--   - rls_audit.function_acl_baselines

-- 1. SSO handoff helper & table
drop function if exists private.cleanup_expired_vendor_sso_handoffs();
drop table if exists private.vendor_sso_handoffs;

-- 2. GST report preparation table
drop table if exists public.vendor_gst_reports;

-- 3. Compliance triggers, functions, and tables
drop trigger if exists trg_log_vendor_compliance_event on public.vendor_compliance_documents;
drop function if exists private.log_vendor_compliance_event();
drop table if exists public.vendor_compliance_events;

drop trigger if exists trg_guard_vendor_compliance_mutation on public.vendor_compliance_documents;
drop function if exists private.guard_vendor_compliance_mutation();
drop table if exists public.vendor_compliance_documents;

-- 4. Compliance storage policies (do NOT force-delete stored objects; review/export first)
drop policy if exists "Vendors read own compliance files" on storage.objects;
drop policy if exists "Vendors upload own compliance files" on storage.objects;
drop policy if exists "Vendors update own compliance files" on storage.objects;
drop policy if exists "Vendors delete own compliance files" on storage.objects;

-- 5. Vendor support ticket storage policies, RPC, trigger, and message RLS
drop policy if exists "Vendors upload own ticket attachments" on storage.objects;
drop policy if exists "Vendors read own ticket attachments" on storage.objects;

drop function if exists public.mark_vendor_ticket_read(uuid);

drop trigger if exists trg_sync_vendor_ticket_on_message on public.support_ticket_messages;
drop function if exists private.sync_vendor_ticket_on_message();

drop policy if exists "Vendors can read own support messages" on public.support_ticket_messages;
drop policy if exists "Vendors can create own support messages" on public.support_ticket_messages;
