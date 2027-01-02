import { prepareForOCR } from './imageProcessor';
import { extractText, isInvoiceLikely } from './ocr';
import { extractPdfText } from './pdfTextExtractor';
import { reconstructInvoiceTable, StructuredRow } from './tableReconstructor';
import { parseInvoiceLines } from './parser';
import { parseCsvFile } from './csvImporter';
import { parseXlsxFile } from './xlsxImporter';
import { matchCategory } from './categoryMatcher';
import { PipelineResult, ReviewItem, ImportSummary, ParsedProduct, ImportDocumentMetadata } from './types';
import { IMPORT_STATUS, DEFAULT_IMPORT_VALUES } from './constants';
import { invoiceTemplates } from './invoiceTemplates';
import { supabase } from '../lib/supabase';
import { normalizeInvoiceRow } from './fieldNormalizer';

function isCsvFile(file: File): boolean {
  const csvMimeTypes = ['text/csv', 'application/csv'];
  return csvMimeTypes.includes(file.type.toLowerCase()) || file.name.toLowerCase().endsWith('.csv');
}

function isXlsxFile(file: File): boolean {
  return file.name.toLowerCase().endsWith('.xlsx');
}

function isTabularFile(file: File): boolean {
  return isCsvFile(file) || isXlsxFile(file);
}

function normalizeCategoryLabel(value: unknown): string {
  return String(value ?? '').trim().toLowerCase().replace(/&/g, 'and').replace(/[^a-z0-9]+/g, ' ').trim();
}

function resolveCategoryId(product: ParsedProduct, categories: { id: string; name: string }[] | null | undefined, fallbackName: string): string | null {
  if (!categories?.length) return null;

  const inferred = categories.find(c => normalizeCategoryLabel(c.name) === normalizeCategoryLabel(fallbackName));
  // A confident product-name classification wins over supplier/category labels.
  if (inferred && normalizeCategoryLabel(fallbackName) !== "other") return inferred.id;

  const supplied = normalizeCategoryLabel(product.category ?? product.sourceCategory);
  if (supplied && !['other', 'other and miscellaneous', 'general', 'miscellaneous', 'uncategorized', 'grocery', 'grocery and staples', 'beverages', 'drinks and beverages', 'dairy', 'personal care', 'beauty and personal care', 'home and living', 'household and cleaning', 'snacks and packaged foods'].includes(supplied)) {
    const exact = categories.find(c => normalizeCategoryLabel(c.name) === supplied);
    if (exact) return exact.id;

    const aliases: Record<string, string[]> = {
      'pet store': ['pet food and treats'],
      'pet supplies': ['pet food and treats'],
      'dairy store': ['dairy'],
      'bakery store': ['bakery'],
      'juices fruit drinks': ['fruit juices and drinks'],
      'fruit drinks': ['fruit juices and drinks'],
      'juice drinks': ['fruit juices and drinks'],
      'soft drinks': ['soft drinks and soda'],
      'energy drinks': ['health and energy drinks'],
      'energy drink': ['health and energy drinks'],
      'beauty cosmetics': ['skin care'],
      hardware: ['hardware and tools'],
      'hardware store': ['hardware and tools'],
      stationery: ['stationery'],
      electronics: ['electronics'],
      'mobile shop': ['smartphones'],
      fashion: ['clothing'],
      'fashion store': ['clothing']
    };

    const candidates = aliases[supplied] ?? [];
    for (const candidate of candidates) {
      const match = categories.find(c => normalizeCategoryLabel(c.name) === normalizeCategoryLabel(candidate));
      if (match) return match.id;
    }
  }

  const fallback = categories.find(c => normalizeCategoryLabel(c.name) === normalizeCategoryLabel(fallbackName));
  return fallback?.id ?? null;
}


function extractDocumentMetadata(text: string, file: File): ImportDocumentMetadata {
  const lines = text.split(/\r?\n/).map(line => line.replace(/^\s*\[-?\d+(?:\.\d+)?,-?\d+(?:\.\d+)?\]\s*/, '').trim()).filter(Boolean);
  const flat = lines.join(' ');
  const documentType = /delivery\s*challan|challan/i.test(flat) ? 'Delivery Challan'
    : /credit\s*note/i.test(flat) ? 'Credit Note'
    : /debit\s*note/i.test(flat) ? 'Debit Note'
    : /tax\s*invoice/i.test(flat) ? 'Tax Invoice'
    : /invoice/i.test(flat) ? 'Invoice'
    : /purchase\s*bill/i.test(flat) ? 'Purchase Bill'
    : /receipt/i.test(flat) ? 'Receipt'
    : /\.csv$/i.test(file.name) ? 'CSV Purchase Record'
    : /\.xlsx$/i.test(file.name) ? 'Excel Workbook (.xlsx)' : 'Other Document';
  const numberMatch = flat.match(/(?:invoice|bill|challan|voucher)\s*(?:no\.?|number|#)\s*[:#-]?\s*([A-Z0-9][A-Z0-9\/-]{1,30})/i);
  const dateMatch = flat.match(/(?:invoice|bill|challan|document)?\s*date\s*[:#-]?\s*(\d{1,2}[\/-]\d{1,2}[\/-]\d{2,4}|\d{4}[\/-]\d{1,2}[\/-]\d{1,2})/i)
    || flat.match(/\bdate\s*[:#-]?\s*(\d{1,2}[\/-]\d{1,2}[\/-]\d{2,4})/i);
  const gstIndex = lines.findIndex(line => /\bGSTIN\b/i.test(line));
  const supplierCandidates = (gstIndex >= 0 ? lines.slice(Math.max(0, gstIndex - 5), gstIndex + 1).reverse() : lines.slice(0, 12))
    .filter(line => /[A-Za-z]{3}/.test(line))
    .filter(line => !/tax invoice|original for|duplicate for|triplicate|gstin|phone|email|state|place of supply|invoice no|bill no|date:/i.test(line));
  const isCompanyHeading = (line: string) => {
    const letters = line.match(/[A-Za-z]/g) || [];
    const upper = line.match(/[A-Z]/g) || [];
    const words = line.match(/[A-Za-z]{2,}/g) || [];
    return letters.length >= 8 && words.length >= 2 && upper.length / letters.length > 0.72
      && line.length <= 100
      && !/tax invoice|original for|duplicate for|triplicate|gstin|phone|email|state|place of supply|invoice|bill to|ship to|date|address/i.test(line);
  };
  const billToIndex = lines.findIndex(line => /\bbill\s*to\b/i.test(line));
  const headerLines = lines.slice(0, billToIndex >= 0 ? billToIndex : Math.min(lines.length, 18));
  const supplierName = headerLines.find(isCompanyHeading) || supplierCandidates.find(isCompanyHeading) || '';
  const parsedDate = dateMatch?.[1] || '';
  const dmy = parsedDate.match(/^(\d{1,2})[\/-](\d{1,2})[\/-](\d{2,4})$/);
  const documentDate = dmy ? `${dmy[3].length === 2 ? `20${dmy[3]}` : dmy[3]}-${dmy[2].padStart(2, '0')}-${dmy[1].padStart(2, '0')}` : parsedDate;
  return { documentType, documentNumber: numberMatch?.[1] || '', documentDate, supplierName: supplierName.replace(/\s+/g, ' ').trim() };
}

export async function runImportPipeline(file: File): Promise<PipelineResult> {
  if (!file) throw new Error('Pipeline execution aborted: No file payload provided.');

  let parsedProducts: ParsedProduct[] = [];
  let sourceDocumentText = '';

  if (isCsvFile(file)) {
    console.log('CSV detected: Routing directly to CSV Importer without OCR or PDF processing...');
    parsedProducts = await parseCsvFile(file);
    console.log('CSV parsing completed. Total parsed items:', parsedProducts.length);
  } else if (isXlsxFile(file)) {
    console.log('Excel workbook detected: Reading the first worksheet and normalising supplier columns...');
    parsedProducts = await parseXlsxFile(file);
    console.log('Excel parsing completed. Total parsed items:', parsedProducts.length);
  } else {
    let fullText = '';
    let requiresOcr = false;

    if (file.type === 'application/pdf') {
      try {
        fullText = await extractPdfText(file);
        requiresOcr = !(fullText.length >= 50 && isInvoiceLikely(fullText));
      } catch (error) {
        console.warn('Failed to extract native PDF text, falling back to OCR:', error);
        requiresOcr = true;
      }
    } else if (file.type.startsWith('image/')) {
      requiresOcr = true;
    } else {
      throw new Error(`Unsupported file layout format: ${file.type}`);
    }

    if (requiresOcr) {
      fullText = '';
      const processedImageUrls = await prepareForOCR(file);
      if (processedImageUrls.length === 0) throw new Error('Pipeline execution aborted: File preparation stage failed to return valid image paths.');
      for (const imageUrl of processedImageUrls) {
        try {
          const res = await fetch(imageUrl);
          const blob = await res.blob();
          const inputForOcr = new File([blob], typeof imageUrl === 'string' ? (imageUrl.split('/').pop() || 'page.png') : 'page.png', { type: blob.type });
          fullText += await extractText(inputForOcr) + '\n';
        } catch (error) {
          console.error(error);
        }
      }
    }

    sourceDocumentText = fullText;
    const reconstructedRows: StructuredRow[] = reconstructInvoiceTable(fullText);
    // Native PDF extraction is coordinate-tagged. If its table cannot be
    // reconstructed, do not pass hundreds of layout fragments (coordinates,
    // headers, addresses and totals) into the generic line parser as products.
    const hasNativePdfCoordinates = /^\s*\[-?\d+(?:\.\d+)?,-?\d+(?:\.\d+)?\]/m.test(fullText);
    if (hasNativePdfCoordinates && reconstructedRows.length === 0) {
      throw new Error('Could not identify the invoice item table. No products were imported. Please upload a clearer PDF or an image of the invoice.');
    }
    if (reconstructedRows.length > 0) {
      const normalizedRows = ['productName | hsn | quantity | unit | sellingPrice | mrp | batch | expiry | manufacturingDate | gst | ptr | pts | netRate | cgst | sgst | igst | barcode | sku | manufacturer | brand'];
      for (const rowObj of reconstructedRows) {
        const normObj = normalizeInvoiceRow(rowObj);
        normalizedRows.push([
          normObj.productName, normObj.hsn, normObj.quantity, normObj.unit,
          normObj.sellingPrice ?? normObj.purchasePrice, normObj.mrp, normObj.batch, normObj.expiry,
          normObj.manufacturingDate || normObj.mfgDate, normObj.gst,
          normObj.ptr, normObj.pts, normObj.netRate, normObj.cgst,
          normObj.sgst, normObj.igst, normObj.barcode, normObj.sku,
          normObj.manufacturer, normObj.brand, normObj.amount
        ].map(value => value ?? '').join(' | '));
      }
      parsedProducts = parseInvoiceLines(normalizedRows);
    } else {
      let selectedTemplate = invoiceTemplates.find(t => t.detect(fullText));
      if (!selectedTemplate) selectedTemplate = invoiceTemplates[invoiceTemplates.length - 1];
      if (!selectedTemplate) throw new Error('Unsupported invoice format.');
      const cleanLines = selectedTemplate.parse(fullText);
      if (cleanLines.length === 0) return { items: [], summary: { total: 0, newProducts: 0, existingProducts: 0, needsReview: 0 }, documentMetadata: extractDocumentMetadata(sourceDocumentText, file) };
      parsedProducts = parseInvoiceLines(cleanLines);
    }
  }

  if (parsedProducts.length === 0) return { items: [], summary: { total: 0, newProducts: 0, existingProducts: 0, needsReview: 0 } };

  // Match through the existing read-only Supabase RPC. It returns only a
  // unique master product ID and match method; vendor sessions never read
  // master product rows or image URLs, and no Edge Function/API key is needed.
  const { data: categories, error: categoriesError } = await supabase
    .from('product_categories')
    .select('id,name')
    .eq('status', 'active')
    .not('parent_id', 'is', null);
  if (categoriesError) {
    throw new Error(`Could not load product categories: ${categoriesError.message}`);
  }

  // Use the database resolver as the authoritative product-name classifier.
  // Do not pass supplier categories here: invoice category columns can be wrong
  // (e.g. food products labelled Hair Care). Unknown names fall back to the
  // local matcher / manual review rather than inheriting a bad supplier label.
  const databaseCategoryIds = await Promise.all(parsedProducts.map(async (product) => {
    if (!product.name?.trim()) return null;
    const { data, error } = await supabase.rpc('rivocity_resolve_leaf_category', {
      p_product_name: product.name.trim(),
      p_source_category: null
    });
    if (error) {
      console.warn(`Database category resolution failed for "${product.name}":`, error.message);
      return null;
    }
    return typeof data === 'string' && data ? data : null;
  }));

  const engineMatches = new Map<number, {
    productId: string;
    confidence: number;
    matchType: 'Exact' | 'Fuzzy' | 'None';
    matchMethod?: 'normalized_name' | 'known_alias' | 'barcode' | 'fuzzy_verified' | 'family_variant_verified' | 'family_variant_barcode' | null;
    decision: 'match' | 'new' | 'review';
    reviewReason?: string | null;
    potentialMatchCount?: number;
  }>();

  // The database makes the authoritative identity decision. Complete but ambiguous identities
  // become provisional catalogue SKUs with pending verification; incomplete or barcode-conflict
  // rows remain in the vendor's import preview and are never sent to an admin queue.
  for (let offset = 0; offset < parsedProducts.length; offset += 50) {
    const chunk = parsedProducts.slice(offset, offset + 50);
    const namedChunk = chunk
      .map((product, localIndex) => ({ product, localIndex }))
      .filter(({ product }) => Boolean(product.name?.trim()));
    if (namedChunk.length === 0) continue;

    await Promise.all(namedChunk.map(async ({ product, localIndex }) => {
      let classified: any = null;
      let error: any = null;

      if (product.catalogProductId) {
        const validated = await supabase.rpc('resolve_vendor_import_catalogue_id', {
          p_catalog_product_id: product.catalogProductId,
          p_brand: product.brand || null,
          p_pack_size: product.packSize || product.weight || null,
          p_unit: product.unit || null,
          p_variant: product.variant || null,
          p_packaging_type: product.packagingType || null
        });
        error = validated.error;
        const row = Array.isArray(validated.data) ? validated.data[0] : validated.data;
        if (row?.universal_product_id) {
          classified = {
            decision: 'match',
            universal_product_id: row.universal_product_id,
            match_method: row.match_method || 'normalized_name'
          };
        }
      }

      if (!classified && !error) {
        const result = await supabase.rpc('classify_vendor_import_master', {
          p_name: product.name!.trim(),
          p_brand: product.brand || null,
          p_pack_size: product.packSize || product.weight || null,
          p_unit: product.unit || null,
          p_variant: product.variant || null,
          p_barcode: product.barcode || null,
          p_packaging_type: product.packagingType || null
        });
        error = result.error;
        classified = Array.isArray(result.data) ? result.data[0] : result.data;
      }

      if (error) {
        throw new Error(`Catalogue matching failed for "${product.name}": ${error.message}`);
      }

      const productId = classified?.universal_product_id
        ? String(classified.universal_product_id)
        : '';
      const hasCompleteIdentity = Boolean(product.brand?.trim() && (product.packSize || product.weight)?.trim() && !product.barcode?.trim());
      const decision = productId ? 'match' : (classified?.decision === 'new' || (classified?.decision === 'review' && hasCompleteIdentity) ? 'new' : 'review');
      const method = classified?.match_method;
      const matchMethod = method === 'barcode' || method === 'known_alias'
        || method === 'normalized_name' || method === 'fuzzy_verified'
        || method === 'family_variant_verified' || method === 'family_variant_barcode'
        ? method : null;
      const potentialMatchCount = Number(classified?.potential_match_count || 0);
      const reviewReason = classified?.decision !== 'review' ? null
        : !product.brand ? 'Brand is missing; Rivocity cannot safely identify the manufacturer.'
        : !(product.packSize || product.weight) ? 'Pack size is missing; Rivocity cannot verify the exact sellable SKU.'
        : product.barcode ? 'The supplied barcode did not resolve to one unique compatible master product.'
        : potentialMatchCount > 0
          ? `Rivocity found ${potentialMatchCount} similar catalogue candidate(s) with the same brand and pack size, but no unique product/variant match.`
          : 'The product identity is incomplete or does not meet the safe auto-match rules. Add a barcode or clearer variant/packaging details.';

      engineMatches.set(offset + localIndex, {
        productId,
        decision,
        confidence: productId ? (matchMethod === 'fuzzy_verified' ? 92 : 100) : 0,
        matchType: productId ? (matchMethod === 'fuzzy_verified' ? 'Fuzzy' : 'Exact') : 'None',
        matchMethod,
        reviewReason,
        potentialMatchCount
      });
    }));
  }

  // Load only the canonical display name and shared image for confirmed matches.
  // Vendors cannot read or modify the master catalogue rows directly.
  const catalogueDetailsById = new Map<string, { canonical_name: string; image_url: string | null }>();
  const matchedCatalogueIds = Array.from(new Set(
    Array.from(engineMatches.values()).map(match => match.productId).filter(Boolean)
  ));
  for (let offset = 0; offset < matchedCatalogueIds.length; offset += 100) {
    const { data, error } = await supabase.rpc('get_vendor_import_catalogue_details', {
      p_product_ids: matchedCatalogueIds.slice(offset, offset + 100)
    });
    if (error) throw new Error(`Could not load matched catalogue display details: ${error.message}`);
    (data || []).forEach((row: any) => {
      if (row?.universal_product_id) {
        catalogueDetailsById.set(String(row.universal_product_id), {
          canonical_name: String(row.canonical_name || ''),
          image_url: row.image_url ? String(row.image_url) : null
        });
      }
    });
  }

  const reviewItems: ReviewItem[] = [];
  let newProductsCount = 0;
  let existingProductsCount = 0;
  let needsReviewCount = 0;

  for (let i = 0; i < parsedProducts.length; i++) {
    const product = parsedProducts[i];
    const categoryMatch = matchCategory(product);
    const productMatch = engineMatches.get(i) || { productId: '', confidence: 0, matchType: 'None' as const, decision: 'review' as const, reviewReason: 'No catalogue matching decision was returned.' };

    // A confident product-name classification wins over supplier-provided category labels. Generic or unknown names may fall back to a valid supplied leaf category.
    const resolvedCategory = databaseCategoryIds[i]
      || resolveCategoryId(product, categories, categoryMatch.categoryName);
    // Never drop an otherwise valid product because category classification failed.
    // Route it to the active "Other" leaf category and visibly flag it for correction.
    const otherCategoryId = categories.find((category: any) =>
      String(category.name || "").trim().toLowerCase() === "other"
    )?.id || null;
    const categoryUnassigned = !resolvedCategory;
    const finalCategory = resolvedCategory || otherCategoryId;
    const finalStock = product.quantity ?? DEFAULT_IMPORT_VALUES.STOCK;
    const hasUsablePrice = product.sellingPrice !== null && product.sellingPrice !== undefined && Number(product.sellingPrice) > 0;

    let status: typeof IMPORT_STATUS[keyof typeof IMPORT_STATUS];
    // Tabular supplier rows may omit the vendor selling price. Keep them selectable;
    // the database creates an inactive vendor offer until the vendor supplies a selling price and stock.
    const hasVerifiedCatalogueMatch = productMatch.matchType === 'Exact'
      || (productMatch.matchType === 'Fuzzy' && productMatch.matchMethod === 'fuzzy_verified');
    if (!product.name || (!isTabularFile(file) && !hasUsablePrice)) {
      status = IMPORT_STATUS.NEEDS_REVIEW;
      needsReviewCount++;
    } else if (productMatch.decision === 'new' || isTabularFile(file)) {
      status = IMPORT_STATUS.NEW;
      newProductsCount++;
    } else if (productMatch.decision === 'match' && hasVerifiedCatalogueMatch) {
      status = IMPORT_STATUS.MATCH_FOUND;
      existingProductsCount++;
    } else {
      // Possible duplicate or insufficient identity: do not create a second SKU.
      status = IMPORT_STATUS.NEEDS_REVIEW;
      needsReviewCount++;
    }

    const catalogueDetails = productMatch.productId
      ? catalogueDetailsById.get(productMatch.productId)
      : undefined;
    const reviewItem: ReviewItem = {
      ...product,
      sourceName: product.name,
      name: catalogueDetails?.canonical_name || product.name,
      catalogProductName: catalogueDetails?.canonical_name || null,
      imageUrl: catalogueDetails?.image_url || null,
      id: `rev-${i}-${Date.now()}`,
      // OCR rows missing a vendor selling price require manual review; tabular supplier rows may be imported inactive.
      selected: status !== IMPORT_STATUS.NEEDS_REVIEW,
      category: finalCategory,
      categoryUnassigned,
      stock: finalStock,
      unit: product.unit ?? null,
      packSize: product.packSize ?? null,
      costPrice: product.costPrice ?? null,
      invoiceAmount: product.invoiceAmount ?? null,
      mrp: product.mrp ?? null,
      manufacturer: product.manufacturer ?? null,
      brand: product.brand ?? null,
      catalogProductId: productMatch.decision === 'match' ? productMatch.productId : null,
      description: product.description ?? null,
      categoryId: product.categoryId ?? null,
      verificationStatus: product.verificationStatus ?? null,
      barcode: product.barcode ?? null,
      sku: product.sku ?? null,
      purchaseRate: product.purchaseRate ?? product.costPrice ?? null,
      sellingPrice: product.sellingPrice ?? null,
      ptr: product.ptr ?? null,
      pts: product.pts ?? null,
      scheme: product.scheme ?? null,
      schemeDiscount: product.schemeDiscount ?? null,
      netRate: product.netRate ?? null,
      gst: product.gstRate ?? null,
      gstRate: product.gstRate ?? null,
      gstSlab: product.gstSlab ?? null,
      cgst: product.cgst ?? null,
      sgst: product.sgst ?? null,
      igst: product.igst ?? null,
      hsn: product.hsnCode ?? null,
      hsnCode: product.hsnCode ?? null,
      batch: product.batch ?? null,
      expiry: product.expiry ?? null,
      manufacturingDate: product.manufacturingDate ?? null,
      lowStockThreshold: product.lowStockThreshold ?? null,
      notes: product.notes ?? null,
      prescriptionRequired: product.prescriptionRequired ?? null,
      invoiceRaw: product.rawText ?? null,
      status,
      // Preserve the SQL resolver's exact-match reason for audit/debugging.
      productMatch: productMatch.decision === 'match' ? productMatch : null,
      catalogueReviewReason: productMatch.reviewReason || null,
      categoryMatch: categoryMatch.confidence > 0 ? categoryMatch : null
    };

    reviewItems.push(reviewItem);
  }

  const summary: ImportSummary = {
    total: reviewItems.length,
    newProducts: newProductsCount,
    existingProducts: existingProductsCount,
    needsReview: needsReviewCount
  };

  return { items: reviewItems, summary, documentMetadata: extractDocumentMetadata(sourceDocumentText, file) };
}