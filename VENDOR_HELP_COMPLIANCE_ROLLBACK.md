# RivoCity — Vendor Help Center & Compliance Rollback Procedure

**Rollback SQL:** `supabase/rollbacks/20261228170000_vendor_help_compliance_system_rollback.sql`

## Safety Guarantees
This rollback removes **only** database objects created by `20261228170000_vendor_help_compliance_system.sql`:
- `private.cleanup_expired_vendor_sso_handoffs()` and `private.vendor_sso_handoffs`
- `public.vendor_gst_reports`
- `public.vendor_compliance_events` and `private.log_vendor_compliance_event()`
- `public.vendor_compliance_documents` and `private.guard_vendor_compliance_mutation()`
- Storage policies on `vendor-compliance-documents` (uploaded files are preserved for manual export/review)
- Vendor ticket attachment storage policies, `public.mark_vendor_ticket_read(uuid)`, `private.sync_vendor_ticket_on_message()`, and vendor policies on `public.support_ticket_messages`

It does **NOT** delete or alter:
- `public.vendors`, `public.vendor_profiles`, `public.vendor_support_tickets`, `public.support_ticket_messages`
- `public.orders`, `public.order_items`, `public.invoices`, `public.vendor_settlements`, `public.subscriptions`
- Existing customer/rider/admin triggers or RLS policies
- Excluded tables (`private.bb99_scheduler_auth`, `rls_audit.baselines`, `rls_audit.rollback_scripts`, `rls_audit.function_acl_baselines`)

## Execution Steps (Staging or Production Emergency)
1. **Export compliance records first** (if any real documents/events exist):
   ```sql
   -- Export vendor_compliance_documents, vendor_compliance_events, vendor_gst_reports metadata before dropping.
   ```
2. **Revert Edge Functions (if deployed):**
   ```powershell
   supabase functions delete create-vendor-sso-handoff --project-ref <ref>
   supabase functions delete redeem-vendor-sso-handoff --project-ref <ref>
   ```
3. **Run rollback SQL:**
   ```powershell
   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/rollbacks/20261228170000_vendor_help_compliance_system_rollback.sql
   ```
4. **Verify existing systems remain intact:**
   - Check `public.support_ticket_messages` still has customer/super-admin policies and `sync_customer_support_message` trigger.
   - Check `storage.buckets` (`ticket-attachments`) still has `public = false`.
5. **Revert frontend deployments** to previous commit if needed (`vendorportal` `48d6d20`, `rivo-website` `01ec5fb`).
