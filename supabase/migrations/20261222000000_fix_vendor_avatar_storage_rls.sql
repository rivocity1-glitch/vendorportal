-- Restrict vendor-avatars storage access to the authenticated owner of each vendor folder.
-- The vendor portal uploads to: <vendor_id>/<filename>
-- SELECT and UPDATE are required for Storage upsert operations.

DROP POLICY IF EXISTS "Vendors can upload their own store avatars" ON storage.objects;
DROP POLICY IF EXISTS "Vendors can view their own store avatar objects" ON storage.objects;
DROP POLICY IF EXISTS "Vendors can update their own store avatar objects" ON storage.objects;
DROP POLICY IF EXISTS "Vendors can delete their own store avatar objects" ON storage.objects;

CREATE POLICY "Vendors can upload their own store avatars"
ON storage.objects FOR INSERT TO authenticated
WITH CHECK (
  bucket_id = 'vendor-avatars'
  AND cardinality(storage.foldername(name)) = 1
  AND EXISTS (
    SELECT 1 FROM public.vendors v
    WHERE v.id::text = (storage.foldername(name))[1]
      AND v.auth_user_id = (SELECT auth.uid())
  )
);

CREATE POLICY "Vendors can view their own store avatar objects"
ON storage.objects FOR SELECT TO authenticated
USING (
  bucket_id = 'vendor-avatars'
  AND cardinality(storage.foldername(name)) = 1
  AND EXISTS (
    SELECT 1 FROM public.vendors v
    WHERE v.id::text = (storage.foldername(name))[1]
      AND v.auth_user_id = (SELECT auth.uid())
  )
);

CREATE POLICY "Vendors can update their own store avatar objects"
ON storage.objects FOR UPDATE TO authenticated
USING (
  bucket_id = 'vendor-avatars'
  AND cardinality(storage.foldername(name)) = 1
  AND EXISTS (
    SELECT 1 FROM public.vendors v
    WHERE v.id::text = (storage.foldername(name))[1]
      AND v.auth_user_id = (SELECT auth.uid())
  )
)
WITH CHECK (
  bucket_id = 'vendor-avatars'
  AND cardinality(storage.foldername(name)) = 1
  AND EXISTS (
    SELECT 1 FROM public.vendors v
    WHERE v.id::text = (storage.foldername(name))[1]
      AND v.auth_user_id = (SELECT auth.uid())
  )
);

CREATE POLICY "Vendors can delete their own store avatar objects"
ON storage.objects FOR DELETE TO authenticated
USING (
  bucket_id = 'vendor-avatars'
  AND cardinality(storage.foldername(name)) = 1
  AND EXISTS (
    SELECT 1 FROM public.vendors v
    WHERE v.id::text = (storage.foldername(name))[1]
      AND v.auth_user_id = (SELECT auth.uid())
  )
);
