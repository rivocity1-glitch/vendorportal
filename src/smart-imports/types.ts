export interface ParsedProduct {
  name: string | null;
  quantity: number | null;
  mrp: number | null;
  costPrice: number | null;
  sellingPrice?: number | null;
  discountedPrice?: number | null;
  invoiceAmount?: number | null;
  expiry: string | null;
  batch: string | null;
  manufacturer: string | null;
  brand?: string | null;
  catalogProductId?: string | null;
  catalogProductName?: string | null;
  sourceName?: string | null;
  imageUrl?: string | null;
  description?: string | null;
  categoryId?: string | null;
  verificationStatus?: string | null;
  rawText: string;

  // CSV/catalog metadata
  category?: string | null;
  sourceCategory?: string | null;
  productCategory?: string | null;
  subcategory?: string | null;
  variant?: string | null;
  packSize?: string | null;
  packagingType?: string | null;
  lowStockThreshold?: number | null;
  notes?: string | null;
  prescriptionRequired?: boolean | null;

  // Extended pricing/tax fields
  purchaseRate?: number | null;
  ptr?: number | null;
  pts?: number | null;
  scheme?: string | null;
  schemeDiscount?: number | null;
  netRate?: number | null;
  cgst?: number | null;
  sgst?: number | null;
  igst?: number | null;
  hsn?: string | null;

  // Extended extracted fields
  barcode?: string | null;
  sku?: string | null;
  gstRate?: number | null;
  gstSlab?: string | null;
  gstPercent?: number | null;
  hsnCode?: string | null;
  weight?: string | null;
  unit?: string | null;
  confidence?: number | null;
  manufacturingDate?: string | null;
  mfgDate?: string | null;
}

export interface ProductMatch {
  productId: string;
  confidence: number;
  matchType: 'Exact' | 'Fuzzy' | 'None';
  matchMethod?: 'normalized_name' | 'known_alias' | 'barcode' | 'fuzzy_verified' | 'family_variant_verified' | 'family_variant_barcode' | null;
}

export interface CategoryMatch {
  categoryName: string;
  confidence: number;
}

export interface ReviewItem extends ParsedProduct {
  gst: number | null;
  id: string;
  selected: boolean;
  category: string | null;
  categoryUnassigned?: boolean;
  stock: number | null;
  status: 'New' | 'Match Found' | 'Needs Review';
  productMatch: ProductMatch | null;
  categoryMatch: CategoryMatch | null;
  catalogueReviewReason?: string | null;
  unit?: string | null;
  sellingPrice?: number | null;
  invoiceRaw?: string | null;
}

export interface ImportSummary {
  total: number;
  newProducts: number;
  existingProducts: number;
  needsReview: number;
}

export interface ImportDocumentMetadata {
  documentType: string;
  documentNumber: string;
  documentDate: string;
  supplierName: string;
}

export interface PipelineResult {
  items: ReviewItem[];
  summary: ImportSummary;
  documentMetadata: ImportDocumentMetadata;
}