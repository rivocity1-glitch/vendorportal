# RivoCity — Vendor Help Center & Central Compliance Test Report

**Date:** 2026-12-28  
**Branches:** `feature/vendor-help-compliance-system` (`vendorportal` & `rivo-website`)

## Executed Automated Checks
| Check | Target | Result | Notes |
|---|---|---|---|
| Production build (`npm run build`) | `vendorportal` | **PASS** | `vite build` ✓ 2389 modules (`12.56s`); 2 pre-existing `smart-imports` duplicate-key warnings unrelated to this feature |
| ESLint (`npm run lint`) | `rivo-website` | **PASS** | 0 errors, 0 warnings |
| TypeScript (`npx tsc --noEmit`) | `rivo-website` | **PASS** | 0 errors |
| Production build (`tsc -b && vite build`) | `rivo-website` | **PASS** | ✓ 2281 modules (`1.06s`), lazy chunk `VendorVerification-Bcf9qwKL.js` (`39.52 kB`) |
| TypeScript (`npx tsc --noEmit`) | `vendorportal` | **NOT INSTALLED** | `typescript` is not listed in `vendorportal/package.json` |
| Static & logic assertion suite (`verify_compliance_suite.mjs`) | Both repos + SQL + Edge Functions | **PASS** | 36/36 assertions: GSTIN/PAN regex, all 10 doc types, zero stale columns (`file_path`/`verification_method`/`actor_role`), canonical columns, `medical_certificate` sensitivity, `search_path = ''`, single-level storage folders, SSO allowlist/SHA-256/120s/single-use, rollback safety, GST dedup/cancel/platform-fee/missing-tax math, CSV formula neutralization |
| Dist bundle secret scan | Both `dist/assets/*.js` | **PASS** | 0 secret/service-role matches |
| Live read-only schema audit | `fduolwqvevmkgmicyviy` | **PASS** | Confirmed existing tables, RLS policies, triggers, buckets, and `public.is_admin()` |

## Pending Tests (Not Yet Executed — Blocking Merge Approval)
Docker Desktop was stopped during this session and local PostgreSQL 18 requires interactive credentials (no staging Supabase project exists in the organization). Therefore, the following database/E2E tests were **NOT** executed and must be run before merging to `main`:

- [ ] Apply `20261228170000_vendor_help_compliance_system.sql` to a clean local/staging Supabase instance.
- [ ] Re-run migration idempotency check and execute `20261228170000_vendor_help_compliance_system_rollback.sql`.
- [ ] **Scenario A (Support):** Vendor creates ticket → Admin replies → Vendor receives reply → unread flags toggle → verify `is_internal = true` row is hidden from vendor.
- [ ] **Scenario B (Compliance):** Vendor uploads GST doc → Admin rejects with reason → Vendor sees reason & resubmits → Admin verifies → verify audit rows in `vendor_compliance_events`.
- [ ] **Scenario C (Storage Isolation):** Vendor A attempts to read/sign Vendor B's file in `vendor-compliance-documents` and `ticket-attachments` → verify denied.
- [ ] **Scenario D (SSO):** Deploy Edge Functions to staging → Vendor Portal creates handoff → Website redeems within 120s → verify replay and expired code fail with HTTP 401.
- [ ] **Scenario E (GST):** Reconcile multi-invoice period (taxable, CGST, SGST, IGST, cancelled, duplicate, platform fee) in live staging DB.
- [ ] **Scenario F (Regression):** Browser smoke test of Vendor login, dashboard, products, inventory, orders, settlements, customer website login, and marketplace.

## Merge Readiness Verdict
**NOT READY FOR MERGE** — Code, schema reconciliation, security hardening, rollback SQL, Edge Functions, builds, lint, `rivo-website` TypeScript check, and unit/static checks all pass. Remaining blocker is executing the live staging/local Supabase migration + RLS/storage/SSO/E2E tests above before approving production deployment and merging into `main`.
