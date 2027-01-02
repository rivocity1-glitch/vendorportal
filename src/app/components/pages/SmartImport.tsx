import React, { useState, useRef, useMemo, useEffect } from "react";
import { ArrowLeft, Upload, Loader2, Save, Plus, Minus, Columns3 } from "lucide-react";
import { runImportPipeline } from "../../../smart-imports/pipeline";
import { ReviewItem, ImportSummary, ImportDocumentMetadata } from "../../../smart-imports/types";
import { supabase } from "../../../lib/supabase";

interface SmartImportProps {
  onNavigate: (page: string) => void;
}

interface DatabaseCategory {
  id: string;
  name: string;
}

const IMPORT_COLUMNS = [
  { key: "packSize", label: "Pack Size", type: "text" }, { key: "variant", label: "Variant", type: "text" },
  { key: "packagingType", label: "Packaging", type: "text" }, { key: "hsnCode", label: "HSN Code", type: "text" },
  { key: "gstPercent", label: "GST %", type: "number" }, { key: "gstSlab", label: "GST Slab", type: "text" },
  { key: "cgst", label: "CGST", type: "number" }, { key: "sgst", label: "SGST", type: "number" },
  { key: "igst", label: "IGST", type: "number" }, { key: "batch", label: "Batch No", type: "text" },
  { key: "expiry", label: "Expiry Date", type: "text" }, { key: "manufacturingDate", label: "Manufacturing Date", type: "text" },
  { key: "brand", label: "Brand", type: "text" }, { key: "manufacturer", label: "Manufacturer", type: "text" },
  { key: "barcode", label: "Barcode", type: "text" }, { key: "sku", label: "SKU", type: "text" },
  { key: "weight", label: "Weight", type: "text" }, { key: "subcategory", label: "Subcategory", type: "text" },
  { key: "purchaseRate", label: "Purchase Rate (PTR)", type: "number" }, { key: "pts", label: "PTS", type: "number" },
  { key: "sellingPrice", label: "Selling Rate", type: "number" }, { key: "mrp", label: "MRP", type: "number" }, { key: "discountedPrice", label: "Discounted Price", type: "number" }
] as const;
const DEFAULT_IMPORT_COLUMNS = ["packSize", "variant", "purchaseRate", "sellingPrice", "mrp", "discountedPrice"];

const normalizeText = (value: unknown): string => {
  if (value === null || value === undefined) return "";
  return String(value).trim().toLowerCase();
};

const normalizeNumber = (value: unknown): number | null => {
  if (value === null || value === undefined || value === "") return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
};

const sameValue = (a: unknown, b: unknown): boolean => {
  const aNumber = normalizeNumber(a);
  const bNumber = normalizeNumber(b);

  if (aNumber !== null || bNumber !== null) {
    return aNumber === bNumber;
  }

  return normalizeText(a) === normalizeText(b);
};

const sameDate = (a: unknown, b: unknown): boolean => {
  const left = normalizeText(a);
  const right = normalizeText(b);

  if (!left || !right) return left === right;

  return left.slice(0, 10) === right.slice(0, 10);
};

export default function SmartImport({ onNavigate }: SmartImportProps) {
  const [dragActive, setDragActive] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [items, setItems] = useState<ReviewItem[]>([]);
  const [summary, setSummary] = useState<ImportSummary | null>(null);
  const [documentMetadata, setDocumentMetadata] = useState<ImportDocumentMetadata>({ documentType: "Invoice", documentNumber: "", documentDate: "", supplierName: "" });
  const [categories, setCategories] = useState<DatabaseCategory[]>([]);
  const [visibleColumns, setVisibleColumns] = useState<string[]>(DEFAULT_IMPORT_COLUMNS);
  const [showColumnPicker, setShowColumnPicker] = useState(false);
  const [sourceFile, setSourceFile] = useState<{ name: string; sha256: string } | null>(null);
  const [duplicateImport, setDuplicateImport] = useState<{ importedAt: string; fileName: string } | null>(null);
  const [duplicateAcknowledged, setDuplicateAcknowledged] = useState(false);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const topScrollRef = useRef<HTMLDivElement>(null);
  const bottomScrollRef = useRef<HTMLDivElement>(null);

  const handleTopScroll = () => {
    if (bottomScrollRef.current && topScrollRef.current) {
      bottomScrollRef.current.scrollLeft =
        topScrollRef.current.scrollLeft;
    }
  };

  const handleBottomScroll = () => {
    if (topScrollRef.current && bottomScrollRef.current) {
      topScrollRef.current.scrollLeft =
        bottomScrollRef.current.scrollLeft;
    }
  };

  useEffect(() => {
    async function fetchCategories() {
      try {
        const { data, error: sbError } = await supabase
          .from("product_categories")
          .select("id, name")
          .eq("status", "active")
          .not("parent_id", "is", null)
          .order("name");

        if (sbError) throw sbError;

        if (data) setCategories(data);
      } catch (err: any) {
        console.error(
          "Failed to load inventory product categories:",
          err?.message
        );
      }
    }

    fetchCategories();
  }, []);

  const validateSelectedFile = (selectedFile: File) => {
    const fileName = selectedFile.name.toLowerCase();

    const supported = [
      ".pdf",
      ".csv",
      ".xlsx",
      ".jpg",
      ".jpeg",
      ".png",
      ".webp"
    ].some(ext => fileName.endsWith(ext));

    if (!supported) {
      setError(
        "Unsupported file format. Please upload a PDF, CSV, XLSX, JPG, JPEG, PNG or WEBP invoice. Legacy .xls files must be saved as .xlsx first."
      );
      return false;
    }

    setError(null);
    return true;
  };

  const handleFileSubmit = async (file: File) => {
    if (!validateSelectedFile(file)) return;

    setIsLoading(true);
    setError(null);
    setSourceFile(null);
    setDuplicateImport(null);
    setDuplicateAcknowledged(false);

    try {
      const digest = await crypto.subtle.digest("SHA-256", await file.arrayBuffer());
      const sha256 = Array.from(new Uint8Array(digest)).map(byte => byte.toString(16).padStart(2, "0")).join("");
      const { data: { user }, error: authError } = await supabase.auth.getUser();
      if (authError || !user) throw new Error("Authentication failed: no active vendor session was found.");
      const { data: vendor, error: vendorError } = await supabase.from("vendors").select("id").eq("auth_user_id", user.id).single();
      if (vendorError || !vendor) throw new Error(vendorError?.message || "Could not identify the active vendor account.");
      const result = await runImportPipeline(file);
      if (result.items.length === 0) {
        throw new Error('No products were detected. For CSV files, include a Product Name column and at least one price or quantity column.');
      }

      // Detect duplicates by exact file bytes OR by the supplier's bill identity.
      // Vendors often re-download, rename, or rescan the same invoice, changing
      // its bytes while keeping the same supplier + invoice number + date.
      const documentNumber = String(result.documentMetadata.documentNumber || "").trim();
      const supplierName = String(result.documentMetadata.supplierName || "").trim();
      const documentDate = String(result.documentMetadata.documentDate || "").trim();
      let priorImportQuery = supabase
        .from("vendor_smart_import_documents")
        .select("file_name, imported_at")
        .eq("vendor_id", vendor.id)
        .order("imported_at", { ascending: false })
        .limit(1);
      const { data: hashMatch, error: hashError } = await priorImportQuery
        .eq("file_sha256", sha256)
        .maybeSingle();
      if (hashError) throw new Error(`Could not check duplicate imports: ${hashError.message}`);

      let billMatch = null;
      if (documentNumber && documentDate) {
        let billQuery = supabase
          .from("vendor_smart_import_documents")
          .select("file_name, imported_at")
          .eq("vendor_id", vendor.id)
          .eq("document_number", documentNumber)
          .eq("document_date", documentDate)
          .order("imported_at", { ascending: false })
          .limit(1);
        if (supplierName) billQuery = billQuery.ilike("supplier_name", supplierName);
        const { data, error: billError } = await billQuery.maybeSingle();
        if (billError) throw new Error(`Could not check duplicate bill numbers: ${billError.message}`);
        billMatch = data;
      }

      const priorImport = hashMatch || billMatch;
      setSourceFile({ name: file.name, sha256 });
      setDuplicateAcknowledged(false);
      setDuplicateImport(priorImport ? { fileName: priorImport.file_name, importedAt: priorImport.imported_at } : null);
      setItems(result.items);
      setSummary(result.summary);
      setDocumentMetadata(result.documentMetadata);
    } catch (err: any) {
      setError(
        err?.message ||
          "Failed to process the invoice document."
      );
    } finally {
      setIsLoading(false);
    }
  };

  const handleDrag = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();

    if (
      e.type === "dragenter" ||
      e.type === "dragover"
    ) {
      setDragActive(true);
    } else if (e.type === "dragleave") {
      setDragActive(false);
    }
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();

    setDragActive(false);

    if (e.dataTransfer.files?.[0]) {
      handleFileSubmit(e.dataTransfer.files[0]);
    }
  };

  const handleFileChange = (
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    if (e.target.files?.[0]) {
      handleFileSubmit(e.target.files[0]);
    }
  };

  const updateItemField = (
    id: string,
    field: keyof ReviewItem,
    value: any
  ) => {
    setItems(prev =>
      prev.map(item => {
        if (item.id !== id) return item;

        const updated = { ...item, [field]: value };
        if (String(field) === "category") updated.categoryUnassigned = false;
        const isSellingPriceField = String(field) === "sellingPrice";
        if (
          isSellingPriceField &&
          updated.status === "Needs Review" &&
          updated.name?.trim() &&
          Number(updated.sellingPrice) > 0 &&
          updated.productMatch?.matchType === "Exact"
        ) {
          updated.status = "Match Found";
        }

        return updated;
      })
    );
  };

  const toggleSelectAll = (checked: boolean) => {
    setItems(prev =>
      prev.map(item => ({
        ...item,
        selected: item.status === "Needs Review" ? false : checked
      }))
    );
  };

  const handleCancel = () => {
    setDragActive(false);
    setIsLoading(false);
    setItems([]);
    setSummary(null);
    setError(null);
    setSourceFile(null);
    setDuplicateAcknowledged(false);

    if (fileInputRef.current) {
      fileInputRef.current.value = "";
    }

    // Close the duplicate dialog after clearing the import preview so the
    // upload screen is immediately interactive for the next file.
    setDuplicateImport(null);
  };

  const handleSkipDuplicateFile = (event: React.MouseEvent<HTMLButtonElement>) => {
    event.preventDefault();
    event.stopPropagation();
    handleCancel();
  };

  /*
   * ---------------------------------------------------------
   * BUILD THE VENDOR PRODUCT PAYLOAD
   * ---------------------------------------------------------
   *
   * This is deliberately vendor-specific.
   *
   * Re-importing the same supplier CSV must NEVER create a
   * duplicate when the product already exists for this vendor.
   */
  const buildProductPayload = (
    item: ReviewItem,
    vendorId: string
  ) => {
    const effectiveSellingPrice = item.discountedPrice != null && Number(item.discountedPrice) > 0 ? Number(item.discountedPrice) : item.sellingPrice != null && Number(item.sellingPrice) > 0 ? Number(item.sellingPrice) : null;
    const regularSellingRate = item.sellingPrice != null && Number(item.sellingPrice) > 0 ? Number(item.sellingPrice) : null;

    return {
      vendor_id: vendorId,

      name: item.name?.trim() || "",
      brand: item.brand?.trim() || null,
      image_url: null,

      description: item.description?.trim() || "",

      category_id: item.category || null,

      subcategory:
        item.subcategory ?? null,

      price: effectiveSellingPrice,

      cost_price:
        item.costPrice ?? null,

      mrp:
        item.mrp ?? null,

      stock:
        item.stock ?? 0,

      low_stock_threshold:
        item.lowStockThreshold ?? 5,

      status: effectiveSellingPrice !== null && Number(item.stock ?? 0) > 0 ? "active" : "inactive",

      barcode:
        item.barcode ?? null,

      sku:
        item.sku ?? null,

      manufacturer:
        item.manufacturer ?? null,

      batch_number:
        item.batch ?? null,

      expiry_date:
        item.expiry ?? null,

      manufacturing_date:
        item.manufacturingDate ??
        item.mfgDate ??
        null,

      weight:
        item.weight ?? null,

      unit:
        item.unit ?? null,

      purchase_rate:
        item.purchaseRate ??
        item.costPrice ??
        null,

      selling_rate:
        item.sellingPrice ??
        null,

      ptr:
        item.ptr ?? null,

      pts:
        item.pts ?? null,

      scheme:
        item.scheme ?? null,

      scheme_discount:
        item.schemeDiscount ??
        null,

      net_rate:
        item.netRate ??
        null,

      hsn_code:
        item.hsn ??
        item.hsnCode ??
        null,

      gst_rate:
        item.gst ??
        item.gstRate ??
        item.gstPercent ??
        null,

      gst_slab:
        item.gstSlab ??
        null,

      cgst:
        item.cgst ??
        null,

      sgst:
        item.sgst ??
        null,

      igst:
        item.igst ??
        null,

      invoice_raw:
        item.rawText ??
        item.invoiceRaw ??
        null
    };
  };

  /*
   * ---------------------------------------------------------
   * FIND EXISTING PRODUCT
   * ---------------------------------------------------------
   *
   * Priority:
   * 1. Exact vendor + barcode
   * 2. Exact vendor + SKU
   * 3. Exact vendor + normalized name
   *
   * This means a changed quantity/price/etc. updates the
   * existing vendor product instead of inserting a duplicate.
   */
  const findExistingProduct = async (
    vendorId: string,
    item: ReviewItem
  ) => {
    const name = item.name?.trim() || "";
    const barcode = item.barcode?.trim() || "";
    const sku = item.sku?.trim() || "";

    if (barcode) {
      const { data, error } = await supabase
        .from("products")
        .select("*")
        .eq("vendor_id", vendorId)
        .eq("barcode", barcode)
        .limit(1)
        .maybeSingle();

      if (error) throw error;
      if (data) return data;
    }

    if (sku) {
      const { data, error } = await supabase
        .from("products")
        .select("*")
        .eq("vendor_id", vendorId)
        .eq("sku", sku)
        .limit(1)
        .maybeSingle();

      if (error) throw error;
      if (data) return data;
    }

    if (name) {
      const { data, error } = await supabase
        .from("products")
        .select("*")
        .eq("vendor_id", vendorId)
        .ilike("name", name)
        .limit(1)
        .maybeSingle();

      if (error) throw error;
      if (data) return data;
    }

    return null;
  };

  /*
   * ---------------------------------------------------------
   * DETECT ACTUAL CHANGES
   * ---------------------------------------------------------
   *
   * If the CSV contains exactly the same values already stored
   * for this vendor product, nothing is written.
   *
   * If ANY tracked value changed, the existing row is updated.
   *
   * Example:
   *
   * CSV #1: Tata Tea / stock 45 / price 285
   * CSV #2: Tata Tea / stock 50 / price 285
   *
   * Result:
   *   existing product is UPDATED to stock 50.
   *
   * CSV #3 is identical to #2:
   *   SKIPPED.
   */
  const getChangedFields = (
    existingProduct: any,
    nextProduct: any
  ) => {
    const changes: Record<string, any> = {};

    const numericFields = [
      "price",
      "cost_price",
      "mrp",
      "stock",
      "low_stock_threshold",
      "purchase_rate",
      "selling_rate",
      "ptr",
      "pts",
      "scheme_discount",
      "net_rate",
      "gst_rate",
      "cgst",
      "sgst",
      "igst"
    ];

    const textFields = [
      "name",
      "brand",
      "image_url",
      "description",
      "category_id",
      "subcategory",
      "status",
      "barcode",
      "sku",
      "batch_number",
      "weight",
      "unit",
      "hsn_code",
      "gst_slab",
      "invoice_raw"
    ];

    const dateFields = [
      "expiry_date",
      "manufacturing_date"
    ];

    for (const field of numericFields) {
      if (
        !sameValue(
          existingProduct?.[field],
          nextProduct?.[field]
        )
      ) {
        changes[field] = nextProduct[field];
      }
    }

    for (const field of textFields) {
      if (
        !sameValue(
          existingProduct?.[field],
          nextProduct?.[field]
        )
      ) {
        changes[field] = nextProduct[field];
      }
    }

    for (const field of dateFields) {
      if (
        !sameDate(
          existingProduct?.[field],
          nextProduct?.[field]
        )
      ) {
        changes[field] = nextProduct[field];
      }
    }

    return changes;
  };

  const handleImportSelected = async () => {
    if (isLoading) return;
    if (duplicateImport && !duplicateAcknowledged) {
      setError("This file was imported before. Choose Review quantities in the duplicate-file dialog before processing it.");
      return;
    }
    const selectedItems = items.filter(item => item.selected && item.status !== "Needs Review");
    if (selectedItems.length === 0) {
      setError("Select at least one importable product. Products marked Needs Review cannot be processed until their required details are corrected.");
      return;
    }

    setIsLoading(true);
    setError(null);

    const totals = {
      added_vendor_listings: 0,
      updated_vendor_listings: 0,
      new_shared_catalogue_products: 0,
      inactive_vendor_listings: 0,
      failed: 0
    };
    const errors: Array<{ name?: string; error?: string }> = [];

    try {
      const { data: { user }, error: authError } = await supabase.auth.getUser();
      if (authError || !user) {
        throw new Error("Authentication failed: no active vendor session was found.");
      }

      const { data: vendor, error: vendorError } = await supabase
        .from("vendors")
        .select("id")
        .eq("auth_user_id", user.id)
        .single();
      if (vendorError || !vendor) {
        throw new Error(vendorError?.message || "Could not identify the active vendor account.");
      }

      const toPayload = (item: ReviewItem) => ({
        // Persist the canonical master name; keep the supplier's original text
        // separately so the database can independently revalidate the match.
        name: (item.catalogProductName || item.name)?.trim() || "",
        sourceName: (item.sourceName || item.name)?.trim() || "",
        createCatalogueProduct: item.status === "New",
        systemPendingCatalogue: item.status === "New",
        catalogueReviewReason: item.catalogueReviewReason || null,
        // Preserve an exported catalogue ID; it is revalidated against the
        // edited brand, pack size, variant and packaging before import.
        catalogProductId: item.catalogProductId?.trim() || null,
        brand: item.brand?.trim() || null,
        description: item.description?.trim() || null,
        categoryId: item.category || item.categoryId || null,
        sellingPrice: item.sellingPrice != null && Number(item.sellingPrice) > 0
          ? Number(item.sellingPrice)
          : null,
        discountedPrice: item.discountedPrice != null && Number(item.discountedPrice) > 0 ? Number(item.discountedPrice) : null,
        costPrice: item.costPrice != null ? Number(item.costPrice) : null,
        purchaseRate: item.purchaseRate != null ? Number(item.purchaseRate) : null,
        mrp: item.mrp != null ? Number(item.mrp) : null,
        stock: item.stock != null ? Number(item.stock) : 0,
        // Shared customer images are resolved by universal_product_id; vendors do not supply or manage catalogue images.
        imageUrl: null,
        barcode: item.barcode?.trim() || null,
        sku: item.sku?.trim() || null,
        manufacturer: item.manufacturer?.trim() || null,
        weight: item.weight?.trim() || null,
        unit: item.unit?.trim() || null,
        productVariant: item.variant?.trim() || null,
        packagingType: item.packagingType?.trim() || null,
        packSize: item.packSize?.trim() || null,
        batch: item.batch?.trim() || null,
        expiry: item.expiry || null,
        manufacturingDate: item.manufacturingDate || item.mfgDate || null,
        hsnCode: item.hsnCode?.trim() || item.hsn?.trim() || null,
        gstRate: item.gstRate ?? item.gstPercent ?? item.gst ?? null,
        gstSlab: item.gstSlab ?? null,
        cgst: item.cgst ?? null,
        sgst: item.sgst ?? null,
        igst: item.igst ?? null,
        ptr: item.ptr ?? null,
        pts: item.pts ?? null,
        scheme: item.scheme ?? null,
        schemeDiscount: item.schemeDiscount ?? null,
        netRate: item.netRate ?? null,
        lowStockThreshold: item.lowStockThreshold ?? 5
      });

      // Recheck the database decision at commit time. A product is either
      // linked to an existing universal SKU, created as a genuinely new SKU,
      // or sent to the admin queue when a possible duplicate remains.
      const importPayloads: any[] = [];
      let systemPendingCount = 0;

      for (const item of selectedItems) {
        const payload = toPayload(item);

        if (payload.catalogProductId) {
          const { data, error } = await supabase.rpc("resolve_vendor_import_catalogue_id", {
            p_catalog_product_id: payload.catalogProductId,
            p_brand: payload.brand,
            p_pack_size: payload.packSize || payload.weight,
            p_unit: payload.unit,
            p_variant: payload.productVariant,
            p_packaging_type: payload.packagingType
          });
          if (error) throw new Error(`Catalogue ID validation failed for "${payload.sourceName}": ${error.message}`);
          const validated = Array.isArray(data) ? data[0] : data;
          payload.catalogProductId = validated?.universal_product_id
            ? String(validated.universal_product_id)
            : null;
        }

        if (!payload.catalogProductId) {
          const { data, error } = await supabase.rpc("classify_vendor_import_master", {
            p_name: payload.sourceName || payload.name,
            p_brand: payload.brand,
            p_pack_size: payload.packSize || payload.weight,
            p_unit: payload.unit,
            p_variant: payload.productVariant,
            p_barcode: payload.barcode,
            p_packaging_type: payload.packagingType
          });
          if (error) throw new Error(`Catalogue matching failed for "${payload.sourceName}": ${error.message}`);

          const decision = Array.isArray(data) ? data[0] : data;
          if (decision?.decision === "match" && decision.universal_product_id) {
            payload.catalogProductId = String(decision.universal_product_id);
            payload.createCatalogueProduct = false;
          } else if (decision?.decision === "new") {
            payload.catalogProductId = null;
            payload.createCatalogueProduct = true;
            // New shared catalogue rows use the supplier's entered name as the
            // first canonical name. Later verified supplier names are stored as aliases.
            payload.name = payload.sourceName || payload.name;
          } else {
            payload.name = payload.sourceName || payload.name;
            payload.catalogProductId = null;
            const potentialCount = Number(decision?.potential_match_count || 0);
            payload.catalogueReviewReason = !payload.brand
              ? "Brand is missing; Rivocity needs this field before it can create a reliable catalogue SKU."
              : !(payload.packSize || payload.weight)
                ? "Pack size is missing; Rivocity needs this field before it can create a reliable catalogue SKU."
                : payload.barcode
                  ? "The supplied barcode conflicts with an existing catalogue identity; this row must not be auto-created."
                  : potentialCount > 0
                    ? `Rivocity found ${potentialCount} similar catalogue candidate(s). A separate provisional SKU will be created and marked for automated catalogue reconciliation.`
                    : "The product identity needs additional data before a catalogue SKU can be created.";

            // Import every named product as a provisional system-pending SKU.
            // Missing brand, pack size, category, or a conflicting barcode must
            // be flagged for later correction, not silently excluded or queued
            // for manual Admin Review.
            payload.createCatalogueProduct = true;
            payload.systemPendingCatalogue = true;
            systemPendingCount++;
            importPayloads.push(payload);
            continue;
          }
        }

        importPayloads.push(payload);
      }

      // Ambiguous but complete identities are imported as provisional shared SKUs.
      // Their verification metadata remains pending for automated reconciliation;
      // no vendor catalogue match request or Admin Review row is created.

      // Keep each transaction short. Family-aware catalogue matching performs
      // identity checks and family/variant writes per row; large batches can
      // exceed Supabase's statement timeout on real vendor catalogues.
      const IMPORT_BATCH_SIZE = 5;
      for (let offset = 0; offset < importPayloads.length; offset += IMPORT_BATCH_SIZE) {
        const batch = importPayloads.slice(offset, offset + IMPORT_BATCH_SIZE);
        const { data, error: batchError } = await supabase.rpc("import_vendor_products_batch_with_family", {
          p_products: batch
        });
        if (batchError) throw batchError;

        const result = Array.isArray(data) ? data[0] : data;
        if (!result) throw new Error("The database returned an empty import result.");

        totals.added_vendor_listings += Number(result.added_vendor_listings || 0);
        totals.updated_vendor_listings += Number(result.updated_vendor_listings || 0);
        totals.new_shared_catalogue_products += Number(result.new_shared_catalogue_products || 0);
        totals.inactive_vendor_listings += Number(result.inactive_vendor_listings || 0);
        totals.failed += Number(result.failed || 0);
        if (Array.isArray(result.errors)) errors.push(...result.errors);
      }

      if (sourceFile) {
        const { error: historyError } = await supabase.from("vendor_smart_import_documents").insert({
          vendor_id: vendor.id,
          file_name: sourceFile.name,
          file_sha256: sourceFile.sha256,
          document_type: documentMetadata.documentType || null,
          document_number: documentMetadata.documentNumber.trim() || null,
          document_date: documentMetadata.documentDate.trim() || null,
          supplier_name: documentMetadata.supplierName.trim() || null,
          duplicate_of_existing: Boolean(duplicateImport),
          duplicate_action: duplicateImport ? "reimport_confirmed" : "initial_import"
        });
        if (historyError) throw new Error(`Products were imported, but import history could not be saved: ${historyError.message}`);
      }

      alert(
        `Import complete:\n` +
        `- Added vendor listings: ${totals.added_vendor_listings}\n` +
        `- Updated vendor listings: ${totals.updated_vendor_listings}\n` +
        `- New shared catalogue products: ${totals.new_shared_catalogue_products}\n` +
        `- Provisional catalogue SKUs queued for automated reconciliation: ${systemPendingCount}\n` +
        `- Kept inactive (missing selling price or stock): ${totals.inactive_vendor_listings}\n` +
        `- Failed: ${totals.failed}` +
        (errors.length ? `\n\nFirst error: ${errors[0].name || "Product"} — ${errors[0].error || "Unknown error"}` : "")
      );

      handleCancel();
      onNavigate("products");
    } catch (err: any) {
      setError(err?.message || "An error occurred while importing products.");
    } finally {
      setIsLoading(false);
    }
  };

  const liveSummary = useMemo(
    () => ({
      total: items.length,

      newProducts:
        items.filter(
          i => i.status === "New"
        ).length,

      existingProducts:
        items.filter(
          i => i.status === "Match Found"
        ).length,

      needsReview:
        items.filter(
          i => i.status === "Needs Review"
        ).length
    }),
    [items]
  );

  const statusStyles: Record<string, string> = {
    "Match Found":
      "bg-[#D1FAE5] text-[#065F46]",

    New:
      "bg-[#EFF6FF] text-[#1D4ED8]",

    "Needs Review":
      "bg-[#FEE2E2] text-[#991B1B]"
  };

  const inputClass =
    "w-32 h-9 px-2 text-sm border border-transparent hover:border-border rounded-lg bg-background focus:outline-none focus:border-[#10B981]";

  const categoryName = (id: string | null) =>
    categories.find(
      category => category.id === id
    )?.name || id || "";

  return (
    <div className="w-full px-[24px] py-6 bg-background text-foreground min-h-screen space-y-6">
      {duplicateImport && !duplicateAcknowledged && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/50 p-4" role="dialog" aria-modal="true" aria-labelledby="duplicate-import-title">
          <div className="w-full max-w-lg rounded-2xl border border-border bg-card p-6 shadow-2xl space-y-4">
            <div className="flex items-start gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-amber-100 text-amber-700">!</div>
              <div>
                <h3 id="duplicate-import-title" className="text-lg font-semibold">Duplicate file detected</h3>
                <p className="mt-1 text-sm text-muted-foreground">This exact file was imported before. Products will be matched to their existing vendor listings; a second product or catalogue entry will not be created.</p>
              </div>
            </div>
            <div className="rounded-lg bg-muted/50 p-3 text-sm">
              <div><strong>File:</strong> {duplicateImport.fileName}</div>
              <div><strong>Previously imported:</strong> {new Date(duplicateImport.importedAt).toLocaleString()}</div>
            </div>
            <p className="text-sm text-muted-foreground">Choose whether to skip this file or review its quantities. If you continue, the quantities you leave in the Stock to Add column will be added again to current stock.</p>
            <div className="flex flex-wrap justify-end gap-2">
              <button type="button" onClick={handleSkipDuplicateFile} className="h-10 rounded-lg border border-border px-4 text-sm font-medium">Skip file</button>
              <button type="button" onClick={() => setDuplicateAcknowledged(true)} className="h-10 rounded-lg bg-[#10B981] px-4 text-sm font-semibold text-white">Review quantities</button>
            </div>
          </div>
        </div>
      )}



      <div className="flex items-center gap-3">
        <button
          type="button"
          onClick={() =>
            onNavigate("products")
          }
          className="w-9 h-9 rounded-lg border border-border flex items-center justify-center hover:bg-muted text-muted-foreground hover:text-foreground transition-all"
        >
          <ArrowLeft className="w-4 h-4" />
        </button>

        <div>
          <h2 className="text-xl font-bold text-foreground">
            Smart Product Import
          </h2>

          <p className="text-xs text-muted-foreground">
            Upload supplier invoices or CSVs to automatically add products.
          </p>
        </div>
      </div>

      {error && (
        <div role="alert" className="flex items-start gap-3 p-4 bg-red-50 text-red-800 dark:bg-red-950/30 dark:text-red-300 rounded-xl text-sm font-medium border border-red-200 dark:border-red-900/60 break-words">
          <span className="min-w-0">{error}</span>
        </div>
      )}

      {isLoading && (
        <div className="flex flex-col items-center justify-center p-12 bg-card border border-border rounded-xl shadow-sm text-xs text-muted-foreground gap-2">
          <Loader2 className="w-5 h-5 animate-spin text-[#10B981]" />
          <span>
            Synchronizing catalog changes...
          </span>
        </div>
      )}

      {!isLoading && items.length === 0 && (
        <div className="max-w-xl mx-auto">
          <div
            onDragEnter={handleDrag}
            onDragOver={handleDrag}
            onDragLeave={handleDrag}
            onDrop={handleDrop}
            onClick={() =>
              fileInputRef.current?.click()
            }
            className={`border-2 border-dashed rounded-xl p-8 text-center cursor-pointer transition-colors flex flex-col items-center justify-center gap-3 min-h-[260px] ${
              dragActive
                ? "border-[#10B981] bg-[#10B981]/5"
                : "border-border hover:border-[#10B981] bg-card shadow-sm"
            }`}
          >
            <input
              ref={fileInputRef}
              type="file"
              accept=".jpg,.jpeg,.png,.pdf,.csv,.xlsx,text/csv,application/csv"
              onChange={handleFileChange}
              className="hidden"
            />

            <Upload className="w-8 h-8 text-muted-foreground" />

            <div>
              <p className="text-sm font-medium text-foreground">
                Drag and drop your invoice or CSV here, or click to browse
              </p>

              <p className="text-xs text-muted-foreground mt-1">
                Supports PDF, CSV, JPG, JPEG, PNG, WEBP
              </p>
            </div>

            <button
              type="button"
              className="mt-2 h-9 px-4 rounded-lg bg-[#10B981] hover:bg-[#059669] text-white text-xs font-semibold transition-colors"
            >
              Choose File
            </button>
          </div>
        </div>
      )}

      {!isLoading && items.length > 0 && (
        <div className="space-y-6 w-full">


          <section className="rounded-xl border border-border bg-card p-4 space-y-3">
            <div>
              <h3 className="text-sm font-semibold text-foreground">Source document details</h3>
              <p className="text-xs text-muted-foreground">Review the document identity detected from the invoice. Correct any field before importing.</p>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
              <label className="text-xs font-medium text-muted-foreground">Document type
                <select value={documentMetadata.documentType} onChange={e => setDocumentMetadata(current => ({ ...current, documentType: e.target.value }))} className="mt-1 h-10 w-full rounded-lg border border-border bg-background px-3 text-sm text-foreground">
                  {['Tax Invoice','Invoice','Purchase Bill','Delivery Challan','Credit Note','Debit Note','Receipt','CSV Purchase Record','Excel Workbook (.xlsx)','Other Document'].map(value => <option key={value} value={value}>{value}</option>)}
                </select>
              </label>
              <label className="text-xs font-medium text-muted-foreground">Bill / document number
                <input value={documentMetadata.documentNumber} onChange={e => setDocumentMetadata(current => ({ ...current, documentNumber: e.target.value }))} placeholder="Enter bill or challan number" className="mt-1 h-10 w-full rounded-lg border border-border bg-background px-3 text-sm text-foreground" />
              </label>
              <label className="text-xs font-medium text-muted-foreground">Document date
                <input value={documentMetadata.documentDate} onChange={e => setDocumentMetadata(current => ({ ...current, documentDate: e.target.value }))} placeholder="YYYY-MM-DD" className="mt-1 h-10 w-full rounded-lg border border-border bg-background px-3 text-sm text-foreground" />
              </label>
              <label className="text-xs font-medium text-muted-foreground">Wholesaler / distributor
                <input value={documentMetadata.supplierName} onChange={e => setDocumentMetadata(current => ({ ...current, supplierName: e.target.value }))} placeholder="Supplier business name" className="mt-1 h-10 w-full rounded-lg border border-border bg-background px-3 text-sm text-foreground" />
              </label>
            </div>
          </section>

          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">

            <div className="p-4 bg-card border border-border rounded-xl shadow-sm">
              <div className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">
                Products Found
              </div>

              <div className="text-2xl font-bold text-foreground mt-1">
                {liveSummary.total}
              </div>
            </div>

            <div className="p-4 bg-card border border-border rounded-xl shadow-sm">
              <div className="text-xs font-semibold text-muted-foreground uppercase tracking-wider text-[#1D4ED8]">
                New Products
              </div>

              <div className="text-2xl font-bold text-[#1D4ED8] mt-1">
                {liveSummary.newProducts}
              </div>
            </div>

            <div className="p-4 bg-card border border-border rounded-xl shadow-sm">
              <div className="text-xs font-semibold text-muted-foreground uppercase tracking-wider text-[#065F46]">
                Existing Products
              </div>

              <div className="text-2xl font-bold text-[#065F46] mt-1">
                {liveSummary.existingProducts}
              </div>
            </div>

            <div className="p-4 bg-card border border-border rounded-xl shadow-sm">
              <div className="text-xs font-semibold text-muted-foreground uppercase tracking-wider text-[#991B1B]">
                Needs Review
              </div>

              <div className="text-2xl font-bold text-[#991B1B] mt-1">
                {liveSummary.needsReview}
              </div>
            </div>

          </div>

          <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950/20 dark:text-emerald-300">
            Quantity means <strong>stock to add</strong>, not the final stock balance. Importing a new purchase invoice adds its quantity to the current inventory. Adjust it here before processing.
          </div>

          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-end gap-3">

            <div className="flex flex-wrap items-center justify-end gap-2 shrink-0">

              <button
                type="button"
                onClick={handleCancel}
                className="h-9 px-4 rounded-lg border border-border bg-card text-sm text-muted-foreground hover:text-foreground font-medium"
              >
                Cancel
              </button>

              <button
                type="button"
                onClick={handleImportSelected}
                disabled={isLoading || items.filter(i => i.selected && i.status !== "Needs Review").length === 0 || Boolean(duplicateImport && !duplicateAcknowledged)}
                aria-disabled={isLoading || items.filter(i => i.selected && i.status !== "Needs Review").length === 0 || Boolean(duplicateImport && !duplicateAcknowledged)}
                title={duplicateImport && !duplicateAcknowledged
                  ? "Choose Review quantities in the duplicate-file dialog first"
                  : items.filter(i => i.selected && i.status !== "Needs Review").length === 0
                    ? "Select at least one importable product"
                    : "Import selected products into the Universal Catalogue and your vendor listing"}
                className="min-h-9 px-4 py-2 rounded-lg bg-[#10B981] hover:bg-[#059669] text-white text-sm font-medium inline-flex items-center justify-center gap-2 whitespace-nowrap disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {isLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
                {isLoading ? "Processing..." : "Import"}
                ({items.filter(i => i.selected && i.status !== "Needs Review").length})
              </button>

            </div>
          </div>

          <div className="bg-card rounded-xl border border-border overflow-hidden shadow-sm w-full">

            <div className="flex items-center justify-between gap-3 px-1">
            <p className="text-xs text-muted-foreground">Choose which details to show. Product and category stay visible.</p>
            <div className="relative">
              <button type="button" onClick={() => setShowColumnPicker(value => !value)} className="inline-flex h-9 items-center gap-2 rounded-lg border border-border bg-card px-3 text-sm font-medium hover:bg-muted"><Columns3 className="h-4 w-4" /> Columns ({visibleColumns.length})</button>
              {showColumnPicker && <div className="absolute right-0 top-11 z-50 max-h-80 w-64 overflow-y-auto rounded-xl border border-border bg-card p-3 shadow-xl">
                <div className="mb-2 flex items-center justify-between"><span className="text-sm font-semibold">Import columns</span><button type="button" onClick={() => setVisibleColumns(DEFAULT_IMPORT_COLUMNS)} className="text-xs text-[#10B981]">Reset</button></div>
                {IMPORT_COLUMNS.map(column => <label key={column.key} className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-2 text-sm hover:bg-muted"><input type="checkbox" checked={visibleColumns.includes(column.key)} onChange={event => setVisibleColumns(current => event.target.checked ? [...current, column.key] : current.filter(key => key !== column.key))} className="rounded border-border text-[#10B981]" />{column.label}</label>)}
              </div>}
            </div>
          </div>

          <div
              ref={topScrollRef}
              onScroll={handleTopScroll}
              className="smart-import-horizontal-scrollbar overflow-x-auto overflow-y-hidden border-b border-border bg-muted/30"
              style={{
                height: "16px"
              }}
            >
              <div
                style={{
                  width: `${Math.max(1170, 48 + 360 + 190 + 150 + visibleColumns.length * 152 + 190 + 140)}px`,
                  height: "1px"
                }}
              />
            </div>

            <div
              ref={bottomScrollRef}
              onScroll={handleBottomScroll}
              className="smart-import-horizontal-scrollbar overflow-x-auto w-full relative"
            >
              <table
                className="w-max min-w-full whitespace-nowrap border-collapse table-fixed"
                style={{
                  minWidth: `${48 + 360 + 190 + 150 + visibleColumns.length * 152 + 190 + 140}px`
                }}
              >

                <thead>
                  <tr className="border-b border-border bg-muted/40 text-xs font-semibold text-muted-foreground uppercase tracking-wider">

                    <th className="w-12 min-w-12 px-3 py-3 text-left sticky left-0 z-40 bg-card border-r border-border">
                      <input
                        type="checkbox"
                        checked={
                          items.some(i => i.status !== "Needs Review") &&
                          items.filter(i => i.status !== "Needs Review").every(
                            i => i.selected
                          )
                        }
                        onChange={e =>
                          toggleSelectAll(
                            e.target.checked
                          )
                        }
                        className="rounded border-border text-[#10B981]"
                      />
                    </th>

                    <th className="w-[360px] min-w-[360px] px-3 py-3 text-left sticky left-12 z-40 bg-card border-r border-border">
                      Product
                    </th>

                    <th className="w-[190px] min-w-[190px] px-3 py-3 text-left border-r border-border/80">
                      Category
                    </th>

                    <><th className="w-[150px] min-w-[150px] px-3 py-3 text-left">Stock to Add</th>
                    {IMPORT_COLUMNS.filter(column => visibleColumns.includes(column.key)).map(column => (
                      <th key={column.key} className="w-[152px] min-w-[152px] px-3 py-3 text-left">{column.label}</th>
                    ))}</>

                    <th className="w-[190px] min-w-[190px] px-3 py-3 text-left">Profit / Loss</th>
                    <th className="w-[140px] min-w-[140px] px-3 py-3 text-left">
                      Status
                    </th>

                  </tr>
                </thead>

                <tbody>
                  {items.map(item => (
                    <tr
                      key={item.id}
                      className="border-b border-border last:border-b-0 hover:bg-muted/20"
                    >

                      <td className="w-12 min-w-12 px-3 py-2 sticky left-0 z-30 bg-card border-r border-border">
                        <input
                          type="checkbox"
                          checked={item.status === "Needs Review" ? false : item.selected}
                          disabled={item.status === "Needs Review"}
                          title={item.status === "Needs Review" ? "No unique catalogue match or required invoice details are missing; this row cannot be imported" : "Select product; missing vendor price or stock keeps the listing inactive"}
                          onChange={e =>
                            updateItemField(
                              item.id,
                              "selected",
                              e.target.checked
                            )
                          }
                          className="rounded border-border text-[#10B981] disabled:cursor-not-allowed disabled:opacity-40"
                        />
                      </td>

                      <td className="w-[360px] min-w-[360px] px-3 py-2 sticky left-12 z-30 bg-card border-r border-border">
                        <div className="flex w-full items-center gap-2">
                          <div className="h-12 w-12 shrink-0 overflow-hidden rounded-lg border border-border bg-white flex items-center justify-center">
                            {item.imageUrl ? (
                              <img src={item.imageUrl} alt={item.name || "Product"} loading="lazy" className="h-full w-full object-contain" onError={e => { e.currentTarget.style.display = "none"; }} />
                            ) : (
                              <span className="text-[10px] text-muted-foreground text-center px-1">No image</span>
                            )}
                          </div>
                          <input
                          value={item.name || ""}
                          readOnly={Boolean(item.catalogProductId)}
                          title={item.name || ""}
                          aria-label={`Product name: ${item.name || "Unnamed product"}`}
                          onChange={e =>
                            updateItemField(
                              item.id,
                              "name",
                              e.target.value
                            )
                          }
                          className={`w-[280px] min-w-[280px] h-9 px-2 text-sm border border-transparent hover:border-border rounded-lg bg-background focus:outline-none focus:border-[#10B981]`}
                          />
                        </div>
                      </td>

                      <td className="w-[190px] min-w-[190px] px-3 py-2 border-r border-border/80">
                        <select
                          value={item.category || ""}
                          onChange={e =>
                            updateItemField(
                              item.id,
                              "category",
                              e.target.value
                            )
                          }
                          className={`w-full h-9 px-2 text-sm rounded-lg bg-background focus:outline-none focus:border-[#10B981] ${item.categoryUnassigned ? "border-2 border-amber-500 bg-amber-50/70 dark:bg-amber-950/20" : "border border-transparent hover:border-border"}`}
                          title={item.categoryUnassigned ? "Automatically assigned to Other. Select the correct category when known." : "Product category"}
                        >
                          <option value="">
                            Select
                          </option>

                          {categories.map(
                            category => (
                              <option
                                key={category.id}
                                value={category.id}
                              >
                                {category.name}
                              </option>
                            )
                          )}
                        </select>
                        {item.categoryUnassigned && (
                          <div className="mt-1 text-[10px] font-semibold text-amber-600 dark:text-amber-400">
                            ⚠ No category assigned · placed in Other
                          </div>
                        )}
                      </td>

                      <td className="w-[150px] min-w-[150px] px-3 py-2">
                        <div className="inline-flex h-9 items-center gap-1 rounded-lg border border-border bg-background px-1">
                          <button
                            type="button"
                            aria-label={`Decrease stock to add for ${item.name}`}
                            title="Decrease quantity to add"
                            onClick={() => updateItemField(item.id, "stock", duplicateImport && duplicateAcknowledged ? Number(item.stock ?? 0) - 1 : Math.max(0, Number(item.stock ?? 0) - 1))}
                            className="flex h-7 w-7 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
                          >
                            <Minus className="h-3.5 w-3.5" />
                          </button>
                          <input
                            type="number"
                            min={duplicateImport && duplicateAcknowledged ? undefined : 0}
                            step="1"
                            aria-label={`Quantity to add for ${item.name}`}
                            value={item.stock ?? 0}
                            onChange={e => updateItemField(item.id, "stock", e.target.value === "" ? 0 : duplicateImport && duplicateAcknowledged ? Number(e.target.value) : Math.max(0, Number(e.target.value)))}
                            className="h-8 w-14 border-0 bg-transparent text-center text-sm focus:outline-none focus:ring-0"
                          />
                          <button
                            type="button"
                            aria-label={`Increase stock to add for ${item.name}`}
                            title="Increase quantity to add"
                            onClick={() => updateItemField(item.id, "stock", Number(item.stock ?? 0) + 1)}
                            className="flex h-7 w-7 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
                          >
                            <Plus className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </td>

                                            {IMPORT_COLUMNS.filter(column => visibleColumns.includes(column.key)).map(column => {
                        const field = column.key;
                        const value = field === "purchaseRate" ? (item.purchaseRate ?? item.ptr ?? item.costPrice ?? "") : (item as any)[field] ?? "";
                        return <td key={field} className="w-[152px] min-w-[152px] px-3 py-2"><input type={column.type} value={value}
                          onChange={e => {
                            const nextValue = column.type === "number" ? (e.target.value === "" ? null : Number(e.target.value)) : e.target.value;
                            if (field === "purchaseRate") {
                              updateItemField(item.id, "purchaseRate", nextValue);
                              updateItemField(item.id, "ptr", nextValue);
                            } else updateItemField(item.id, field as keyof ReviewItem, nextValue);
                          }} className={inputClass} /></td>;
                      })}

<td className="min-w-[190px] px-3 py-2">
                        {(() => {
                          const cost = Number(item.purchaseRate ?? item.costPrice ?? item.ptr);
                          const regular = Number(item.sellingPrice);
                          const discounted = Number(item.discountedPrice);
                          const effective = Number.isFinite(discounted) && discounted > 0 ? discounted : regular;
                          if (!Number.isFinite(cost) || cost <= 0 || !Number.isFinite(effective) || effective <= 0) return <div className="rounded-lg border border-border bg-muted/40 px-3 py-2 text-xs text-muted-foreground">Add purchase cost and selling rate</div>;
                          const profit = effective - cost;
                          const margin = (profit / effective) * 100;
                          const tone = profit < 0 ? "red" : margin >= 20 ? "green" : "yellow";
                          const style = tone === "red" ? "border-red-500/40 bg-red-500/10 text-red-600" : tone === "green" ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-600" : "border-amber-500/40 bg-amber-500/10 text-amber-600";
                          return <div className={`rounded-lg border px-3 py-2 ${style}`}>
                            <div className="text-xs font-semibold">{profit < 0 ? "Loss" : profit === 0 ? "Break-even" : "Profit"}: ₹{Math.abs(profit).toFixed(2)}</div>
                            <div className="text-[11px] opacity-80">{margin.toFixed(1)}% margin · {tone === "red" ? "Below cost" : tone === "green" ? "High margin" : "Medium / low margin"}</div>
                          </div>;
                        })()}
                      </td>
<td className="w-[140px] min-w-[140px] px-3 py-2">
                        <span
                          className={`inline-flex items-center px-2 py-1 rounded-full text-xs font-semibold ${
                            statusStyles[
                              item.status
                            ] ||
                            "bg-muted text-muted-foreground"
                          }`}
                        >
                          {item.status}
                        </span>
                      </td>

                    </tr>
                  ))}
                </tbody>

              </table>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
