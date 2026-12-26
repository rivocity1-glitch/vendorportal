-- Vendor Payment QR uploads use vendor-QR/<vendor_id>/<filename>.
-- Keep the bucket public for displaying QR images; restrict object writes to the owning vendor.
-- Include SELECT + UPDATE because Supabase Storage upsert requires INSERT, SELECT and UPDATE.

DROP POLICY IF EXISTS "Vendors can upload their own payment QR" ON storage.objects;
DROP POLICY IF EXISTS "Vendors can view their own payment QR" ON storage.objects;
DROP POLICY IF EXISTS "Vendors can update their own payment QR" ON storage.objects;
DROP POLICY IF EXISTS "Vendors can delete their own payment QR" ON storage.objects;

CREATE POLICY "Vendors can upload their own payment QR"
ON storage.objects FOR INSERT TO authenticated
WITH CHECK (
  bucket_id = 'vendor-QR'
  AND cardinality(storage.foldername(name)) = 1
  AND EXISTS (
    SELECT 1 FROM public.vendors v
    WHERE v.id::text = (storage.foldername(name))[1]
      AND v.auth_user_id = (SELECT auth.uid())
  )
);

CREATE POLICY "Vendors can view their own payment QR"
ON storage.objects FOR SELECT TO authenticated
USING (
  bucket_id = 'vendor-QR'
  AND cardinality(storage.foldername(name)) = 1
  AND EXISTS (
    SELECT 1 FROM public.vendors v
    WHERE v.id::text = (storage.foldername(name))[1]
      AND v.auth_user_id = (SELECT auth.uid())
  )
);

CREATE POLICY "Vendors can update their own payment QR"
ON storage.objects FOR UPDATE TO authenticated
USING (
  bucket_id = 'vendor-QR'
  AND cardinality(storage.foldername(name)) = 1
  AND EXISTS (
    SELECT 1 FROM public.vendors v
    WHERE v.id::text = (storage.foldername(name))[1]
      AND v.auth_user_id = (SELECT auth.uid())
  )
)
WITH CHECK (
  bucket_id = 'vendor-QR'
  AND cardinality(storage.foldername(name)) = 1
  AND EXISTS (
    SELECT 1 FROM public.vendors v
    WHERE v.id::text = (storage.foldername(name))[1]
      AND v.auth_user_id = (SELECT auth.uid())
  )
);

CREATE POLICY "Vendors can delete their own payment QR"
ON storage.objects FOR DELETE TO authenticated
USING (
  bucket_id = 'vendor-QR'
  AND cardinality(storage.foldername(name)) = 1
  AND EXISTS (
    SELECT 1 FROM public.vendors v
    WHERE v.id::text = (storage.foldername(name))[1]
      AND v.auth_user_id = (SELECT auth.uid())
  )
);