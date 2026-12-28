# RivoCity — Vendor Help Center & Central Compliance System Implementation

## Architecture Overview
- **Vendor Portal (`vendorportal`)** — Shop operations: orders, products, inventory, store profile & map location (`vendor_profiles` single source of truth), finance/settlements, POS, Help Center (11 categories + contextual `?` drawer), support tickets, compact **Business Verification** card, and **Manage Verification** handoff button.
- **Main RivoCity Website (`rivo-website`)** — Central compliance workflows at `/vendor/verification`: all 10 business document categories, private file uploads, verification audit history, GSTIN format + authorized GSP boundary, and GST report preparation & CSV export (draft/ready_for_ca/exported — never claims direct GST portal filing).
- **Admin Panel (`rivo-admin`)** — Unchanged; existing `Support.tsx` inbox reads `public.vendor_support_tickets` and `public.support_ticket_messages` directly with `is_admin()` privileges.

## Canonical Schema & Column Reconciliation
Previously, `rivo-website` referenced `file_path`, `verification_method`, and `actor_role`. All code now matches `supabase/migrations/20261228170000_vendor_help_compliance_system.sql` verbatim:

| Table | Canonical Column(s) |
|---|---|
| `public.vendor_compliance_documents` | `storage_path`, `original_filename`, `mime_type`, `file_size_bytes`, `is_sensitive`, `is_required`, `gst_registration_status`, `issue_date`, `expiry_date`, `submitted_at`, `verified_at`, `verified_by`, `rejection_reason`, `reviewer_notes`, `verification_provider`, `verification_metadata` |
| `public.vendor_compliance_events` | `id`, `document_id`, `vendor_id`, `document_type`, `previous_status`, `new_status`, `actor_auth_id`, `note`, `created_at` |
| `public.vendor_gst_reports` | `id`, `vendor_id`, `report_type`, `period_start`, `period_end`, `filing_status`, `summary_totals`, `created_by`, `created_at`, `updated_at` |
| `private.vendor_sso_handoffs` | `id`, `code_hash` (SHA-256 hex), `auth_user_id`, `vendor_id`, `destination` (allowlist: `/vendor/verification`), `expires_at`, `consumed_at`, `created_at` |

### Document Types (10)
`gstin`, `fssai`, `drug_license_20`, `drug_license_20c`, `drug_license_21`, `drug_license_21c`, `business_registration`, `pan`, `medical_certificate` (always `is_sensitive = true`), `other`.

### Statuses (8)
`not_required`, `not_submitted`, `submitted`, `under_review`, `verified`, `rejected`, `expired`, `action_required`.

## Existing Tables Reused
- `public.vendors`
- `public.vendor_profiles`
- `public.vendor_support_tickets`
- `public.support_ticket_messages`
- `public.invoices`, `public.order_items`, `public.orders`
- `storage.buckets` → `ticket-attachments` (private, 5 MB)

## Migration & Edge Functions (NOT Applied / NOT Deployed)
- Migration: `supabase/migrations/20261228170000_vendor_help_compliance_system.sql`
- Rollback: `supabase/rollbacks/20261228170000_vendor_help_compliance_system_rollback.sql`
- Edge Function: `supabase/functions/create-vendor-sso-handoff/index.ts` (requires authenticated JWT)
- Edge Function: `supabase/functions/redeem-vendor-sso-handoff/index.ts` (atomic single-use SHA-256 redemption within 120s)
- External dependency: `verify-gstin` Edge Function backed by an authorized GSP provider (not mocked).

## Environment Variables
| App | Variable | Default | Purpose |
|---|---|---|---|
| `vendorportal` | `VITE_MAIN_WEBSITE_URL` | `https://rivocity.com` | Base URL for `/vendor/verification` |
| `rivo-website` | `VITE_VENDOR_PORTAL_URL` | `https://vendor.rivocity.com` | Return URL to Vendor Portal |

No service-role keys, secrets, or tokens are used in frontend env vars or URL query parameters.

## Secure SSO Handoff Flow
1. Vendor Portal invokes `create-vendor-sso-handoff` with the vendor's JWT.
2. Edge Function verifies `public.vendors.auth_user_id = user.id` and validates `destination === '/vendor/verification'`.
3. Generates 32-byte random hex code, stores **only SHA-256 hash** in `private.vendor_sso_handoffs` with 120-second expiry.
4. Opens `https://rivocity.com/vendor/verification#handoff=<code>` (hash fragment — never query string, never sent in HTTP `Referer` or server logs).
5. Website immediately strips `#handoff=...` via `window.history.replaceState` before calling `redeem-vendor-sso-handoff`.
6. Redemption executes an atomic `UPDATE ... WHERE consumed_at IS NULL AND expires_at > now() RETURNING ...`, re-verifies vendor ownership, and returns a one-time `hashed_token` exchanged via `supabase.auth.verifyOtp({ token_hash, type: 'magiclink' })`.
7. If Edge Functions are not deployed yet, both apps gracefully fall back to standard same-account email/password sign-in.

## Deployment Instructions (After Approval & Staging Test)
1. Test migration + rollback on a local/staging Supabase project (never production first).
2. Apply `20261228170000_vendor_help_compliance_system.sql` to `fduolwqvevmkgmicyviy`.
3. Deploy Edge Functions:
   - `supabase functions deploy create-vendor-sso-handoff --project-ref fduolwqvevmkgmicyviy`
   - `supabase functions deploy redeem-vendor-sso-handoff --no-verify-jwt --project-ref fduolwqvevmkgmicyviy` *(uses single-use 256-bit code + SHA-256 hash atomic check)*
4. Deploy updated `vendorportal` and `rivo-website` builds.
