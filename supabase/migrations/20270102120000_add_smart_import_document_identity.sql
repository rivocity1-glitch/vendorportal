-- Store supplier document identity alongside each Smart Import file history row.
ALTER TABLE public.vendor_smart_import_documents
  ADD COLUMN IF NOT EXISTS document_type text,
  ADD COLUMN IF NOT EXISTS document_number text,
  ADD COLUMN IF NOT EXISTS document_date date,
  ADD COLUMN IF NOT EXISTS supplier_name text;

COMMENT ON COLUMN public.vendor_smart_import_documents.document_type IS
  'Source purchase document type, such as tax invoice, invoice, delivery challan, credit note or debit note.';
COMMENT ON COLUMN public.vendor_smart_import_documents.document_number IS
  'Supplier bill, invoice or challan number extracted from or entered for the imported source document.';
COMMENT ON COLUMN public.vendor_smart_import_documents.supplier_name IS
  'Wholesaler or distributor name shown on the source document.';
