-- Keep a per-vendor history of imported source files so exact re-uploads
-- can be identified even when the supplier did not print an invoice/challan number.
CREATE TABLE IF NOT EXISTS public.vendor_smart_import_documents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  vendor_id uuid NOT NULL REFERENCES public.vendors(id) ON DELETE CASCADE,
  file_name text NOT NULL,
  file_sha256 text NOT NULL CHECK (file_sha256 ~ '^[0-9a-f]{64}$'),
  duplicate_of_existing boolean NOT NULL DEFAULT false,
  duplicate_action text NOT NULL DEFAULT 'initial_import'
    CHECK (duplicate_action IN ('initial_import', 'reimport_confirmed')),
  imported_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_vendor_smart_import_documents_lookup
  ON public.vendor_smart_import_documents (vendor_id, file_sha256, imported_at DESC);

ALTER TABLE public.vendor_smart_import_documents ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS vendor_read_own_smart_import_documents
  ON public.vendor_smart_import_documents;
CREATE POLICY vendor_read_own_smart_import_documents
  ON public.vendor_smart_import_documents
  FOR SELECT TO authenticated
  USING (EXISTS (
    SELECT 1 FROM public.vendors v
    WHERE v.id = vendor_smart_import_documents.vendor_id
      AND v.auth_user_id = (SELECT auth.uid())
  ));

DROP POLICY IF EXISTS vendor_insert_own_smart_import_documents
  ON public.vendor_smart_import_documents;
CREATE POLICY vendor_insert_own_smart_import_documents
  ON public.vendor_smart_import_documents
  FOR INSERT TO authenticated
  WITH CHECK (EXISTS (
    SELECT 1 FROM public.vendors v
    WHERE v.id = vendor_smart_import_documents.vendor_id
      AND v.auth_user_id = (SELECT auth.uid())
  ));

GRANT SELECT, INSERT ON public.vendor_smart_import_documents TO authenticated;
