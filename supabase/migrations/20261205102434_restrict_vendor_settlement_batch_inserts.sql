-- Make the settlement RPC the only authenticated vendor path that can
-- create payout batches. The RPC validates auth.uid() and serializes per vendor.
ALTER FUNCTION public.request_daily_vendor_settlement() SECURITY DEFINER;
ALTER FUNCTION public.request_daily_vendor_settlement() SET search_path = public;
REVOKE INSERT ON public.vendor_settlements FROM authenticated;
DROP POLICY IF EXISTS "Vendor create own settlement requests" ON public.vendor_settlements;
REVOKE ALL ON FUNCTION public.request_daily_vendor_settlement() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.request_daily_vendor_settlement() TO authenticated;

-- The catalogue submission RPC is the only vendor write path for review requests.
REVOKE ALL ON FUNCTION public.submit_vendor_catalogue_match_requests(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.submit_vendor_catalogue_match_requests(jsonb) TO authenticated;
