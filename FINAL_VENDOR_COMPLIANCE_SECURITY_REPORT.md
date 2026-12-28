# Final Vendor Compliance Security Report

**Date:** 2026-12-28  
**Supabase Production Project:** `fduolwqvevmkgmicyviy` (**NOT modified**)

## Security Fixes Applied
- **Removed wildcard CORS (`*`) from both SSO Edge Functions:**
  - `supabase/functions/create-vendor-sso-handoff/index.ts`
  - `supabase/functions/redeem-vendor-sso-handoff/index.ts`
  - Now enforce exact allowlist: `https://vendor.rivocity.com`, `https://rivocity.com`, plus optional comma-separated `ALLOWED_ORIGINS` env var. Unauthorized origins receive HTTP `403` with `Vary: Origin`.

## Verified Security Controls (Executed on Disposable Supabase Postgres 17)
- **Vendor isolation:** Vendor B sees `0` rows of Vendor A's `vendor_compliance_documents`, `vendor_compliance_events`, `support_ticket_messages`, and `storage.objects`. `mark_vendor_ticket_read()` returns `false` for non-owners.
- **Anti-self-verification:** Non-admin `INSERT`/`UPDATE` forces `verified_at`, `verified_by`, `verification_provider` to `null`, preserves `is_required` & `verification_metadata`, downgrades forged `gst_registration_status = 'active'` to `'registered'`, and RLS blocks direct `status = 'verified'` updates (`insufficient_privilege`).
- **Sensitive medical certificates:** `medical_certificate` rows force `is_sensitive = true` even if client submits `false`.
- **Storage isolation:** `vendor-compliance-documents` is `public = false` (10 MB, PDF/JPEG/PNG/WEBP); `cardinality(storage.foldername(name)) = 1` blocks nested paths and cross-vendor folder reads.
- **Support internal note privacy:** `is_internal = true` admin notes are hidden from vendor `SELECT` queries while public replies remain visible and trigger reopen/unread flags properly; existing customer support messaging unaffected.
- **SSO handoff table security:** `private.vendor_sso_handoffs` locked from `authenticated`/`anon`/`public`; enforces SHA-256 hex digest (`^[0-9a-f]{64}$`), destination allowlist (`/vendor/verification`), 120s expiry, and atomic single-use redemption.
- **GST report guardrails:** Vendors cannot set `filing_status = 'filed_external'`; CSV exports neutralize formula injection (`= + - @ \t \r`) and label outputs preparation-only.
- **Excluded objects untouched:** `private.bb99_scheduler_auth`, `rls_audit.baselines`, `rls_audit.rollback_scripts`, `rls_audit.function_acl_baselines` verified unchanged before migration, after migration, and after rollback.
- **Secrets:** 0 `service_role` / `sb_secret_` matches in either frontend `dist/` bundle.

## Remaining Security Verification Required Before Merge
- Execute live HTTP tests against deployed staging Edge Functions (`create-vendor-sso-handoff` / `redeem-vendor-sso-handoff`) verifying CORS rejection, `auth.admin.generateLink`, replay/expiry `401`, and cross-vendor mismatch.
- Note: `rivo-admin/src/app/components/pages/Support.tsx` still hardcodes `is_internal: false` when replying (backend RLS already protects internal notes).
