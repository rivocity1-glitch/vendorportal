-- Run automatic reconciliation after the existing family/variant sync trigger.
-- PostgreSQL fires same-event triggers alphabetically by name.
DROP TRIGGER IF EXISTS reconcile_system_pending_catalogue_after_verified_change
  ON public.universal_products;

DROP TRIGGER IF EXISTS zz_reconcile_system_pending_catalogue_after_verified_change
  ON public.universal_products;

CREATE TRIGGER zz_reconcile_system_pending_catalogue_after_verified_change
AFTER INSERT OR UPDATE OF status, data_review_status
ON public.universal_products
FOR EACH ROW
WHEN (NEW.status = 'active' AND NEW.data_review_status IS DISTINCT FROM 'system_pending')
EXECUTE FUNCTION public.reconcile_system_pending_vendor_catalogue_on_catalogue_change();
