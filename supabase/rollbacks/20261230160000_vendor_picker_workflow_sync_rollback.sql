-- Rollback for 20261230160000_vendor_picker_workflow_sync.sql
-- Safe rollback: leaves existing order rows and completed picking data intact.

DROP FUNCTION IF EXISTS public.confirm_order_packed(uuid);
DROP FUNCTION IF EXISTS public.resolve_picker_task_unavailable(uuid, text);
DROP FUNCTION IF EXISTS public.try_mark_order_prepared(uuid, text, text);
DROP FUNCTION IF EXISTS public.ensure_vendor_owner_worker(uuid);
