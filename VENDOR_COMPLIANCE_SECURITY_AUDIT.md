# RivoCity — Vendor Compliance Security Audit

**Supabase project inspected (read-only):** `fduolwqvevmkgmicyviy`  
**Production changes made:** **NONE** (migration not applied, Edge Functions not deployed).

## Explicitly Excluded Objects (Untouched)
- `private.bb99_scheduler_auth`
- `rls_audit.baselines`
- `rls_audit.rollback_scripts`
- `rls_audit.function_acl_baselines`

## Live Schema Compatibility Checks
- `public.is_admin()` confirmed live (`SECURITY DEFINER`, `search_path = 'pg_catalog', 'public', 'auth', 'pg_temp'`, checks `admin_users.role = 'super_admin' AND is_active IS TRUE`).
- `public.support_ticket_messages` confirmed live with `sender_type CHECK (ARRAY['customer','vendor','rider','admin'])` and existing trigger `sync_customer_support_message`.
  - Vendor messaging trigger `private.sync_vendor_ticket_on_message()` was hardened to filter `new.sender_type in ('vendor', 'admin')` and reopen `resolved`/`closed` vendor tickets on vendor reply without interfering with customer/rider tickets.
- `storage.buckets` confirmed `ticket-attachments` is `public = false`, `file_size_limit = 5242880`.
- `vendor_compliance_documents`, `vendor_compliance_events`, `vendor_gst_reports`, and `private.vendor_sso_handoffs` do **not** exist yet in live production.

## Security Hardening Applied in Review
1. **Anti-self-verification trigger (`private.guard_vendor_compliance_mutation()`):**
   - Non-admin `INSERT`/`UPDATE` forces `verified_at = null`, `verified_by = null`, `verification_provider = null`, preserves `is_required` & `verification_metadata`, and blocks non-admins from setting `gst_registration_status` to `'active'`, `'inactive'`, or `'cancelled'`.
   - Forces `is_sensitive = true` for `document_type = 'medical_certificate'`.
2. **Storage isolation (`vendor-compliance-documents` and `ticket-attachments`):**
   - Both buckets are private (`public = false`); documents are accessed solely via 5-minute signed URLs (`createSignedUrl`).
   - All policies enforce `cardinality(storage.foldername(name)) = 1` and `(storage.foldername(name))[1] = v.id::text` (plus `public.is_admin()` for reads/deletes), matching the existing `vendor-avatars` / `vendor-QR` pattern.
   - `vendor-compliance-documents` enforces `file_size_limit = 10485760` (10 MB) and `allowed_mime_types = ['application/pdf', 'image/jpeg', 'image/png', 'image/webp']`.
3. **Internal support note privacy:**
   - `"Vendors can read own support messages"` strictly enforces `is_internal = false`.
   - `"Vendors can create own support messages"` strictly enforces `sender_type = 'vendor'`, `is_internal = false`, and `sender_id = v.id`.
   - Note: `rivo-admin/src/app/components/pages/Support.tsx` currently hardcodes `is_internal: false`; adding an Admin UI toggle for internal notes is tracked as a follow-up item.
4. **SECURITY DEFINER audit:**
   - `private.sync_vendor_ticket_on_message()`: `set search_path = ''`, revoked from `public, anon, authenticated`.
   - `private.guard_vendor_compliance_mutation()`: `set search_path = ''`, `pg_catalog.current_setting`, revoked from `public, anon, authenticated`.
   - `private.log_vendor_compliance_event()`: `set search_path = ''`, revoked from `public, anon, authenticated`.
   - `private.cleanup_expired_vendor_sso_handoffs()`: `set search_path = ''`, `service_role` only.
   - `public.mark_vendor_ticket_read(uuid)`: `set search_path = ''`, explicit `auth.uid()` check, revoked from `public, anon`, granted only to `authenticated`.
5. **SSO Handoff hardening:**
   - `private.vendor_sso_handoffs` locked exclusively to `service_role`.
   - Only SHA-256 hex digest (`^[0-9a-f]{64}$`) stored; never plaintext codes.
   - Destination strictly allowlisted (`CHECK (destination in ('/vendor/verification'))`).
   - 120-second expiry + atomic `UPDATE ... WHERE consumed_at IS NULL AND expires_at > now()`.
   - Hash fragment transport (`#handoff=...`) scrubbed immediately on client mount.
6. **CSV formula-injection protection:**
   - `escapeCsvCell()` neutralizes cells starting with `=`, `+`, `-`, `@`, `\t`, or `\r`.
7. **Bundle & source secret scan:**
   - `vendorportal/dist/assets/*.js`: 0 matches for `service_role`, `SUPABASE_SERVICE_ROLE_KEY`, `sb_secret_`.
   - `rivo-website/dist/assets/*.js`: 0 matches for `service_role`, `SUPABASE_SERVICE_ROLE_KEY`, `sb_secret_`.
   - Zero URL query-string token/GSTIN leaks across client files.

## Remaining Security Verification Required Before Merge
- Execute live RLS isolation tests (Vendor A vs Vendor B), admin verification/rejection transitions, storage cross-folder access denials, and SSO replay/expiry tests in a local or staging Supabase environment (Docker Desktop was not running during this session).
- Confirm `rivo-admin` internal note toggle if Admin UI internal notes are needed at launch.
- Restrict `Access-Control-Allow-Origin` on both SSO Edge Functions to the exact production origins (`https://vendor.rivocity.com`, `https://rivocity.com`) before production deployment.
