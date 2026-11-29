import React, { useState, useRef, useMemo, useEffect } from "react";
import { ArrowLeft, Upload, Loader2, Save } from "lucide-react";
import { runImportPipeline } from "../../../smart-imports/pipeline";
import { ReviewItem, ImportSummary } from "../../../smart-imports/types";
import { supabase } from "../../../lib/supabase";

interface SmartImportProps {
  onNavigate: (page: string) => void;
}

interface DatabaseCategory {
  id: string;
  name: string;
}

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
  const [categories, setCategories] = useState<DatabaseCategory[]>([]);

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
      ".jpg",
      ".jpeg",
      ".png",
      ".webp"
    ].some(ext => fileName.endsWith(ext));

    if (!supported) {
      setError(
        "Unsupported file format. Please upload a PDF, CSV, JPG, JPEG, PNG or WEBP invoice."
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

    try {
      const result = await runImportPipeline(file);
      if (result.items.length === 0) {
        throw new Error('No products were detected. For CSV files, include a Product Name column and at least one price or quantity column.');
      }

      setItems(result.items);
      setSummary(result.summary);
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
        const isPriceField = ["sellingPrice", "mrp", "costPrice", "purchaseRate"].includes(String(field));
        if (isPriceField && updated.status === "Needs Review") {
          const hasUsablePrice = [
            updated.sellingPrice,
            updated.mrp,
            updated.costPrice,
            updated.purchaseRate
          ].some(price => price !== null && price !== undefined && Number(price) > 0);

          if (hasUsablePrice) updated.status = "New";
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
    setItems([]);
    setSummary(null);
    setError(null);

    if (fileInputRef.current) {
      fileInputRef.current.value = "";
    }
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
    const price =
      item.sellingPrice != null &&
      Number(item.sellingPrice) > 0
        ? Number(item.sellingPrice)
        : item.mrp != null &&
            Number(item.mrp) > 0
          ? Number(item.mrp)
          : item.costPrice != null &&
              Number(item.costPrice) > 0
            ? Number(item.costPrice)
            : item.purchaseRate != null &&
                Number(item.purchaseRate) > 0
              ? Number(item.purchaseRate)
              : null;

    return {
      vendor_id: vendorId,

      name: item.name?.trim() || "",
      brand: item.brand?.trim() || null,
      image_url: item.imageUrl && /^https?:\/\//i.test(item.imageUrl) ? item.imageUrl : null,

      description: item.description?.trim() || "",

      category_id: item.category || null,

      subcategory:
        item.subcategory ?? null,

      price,

      cost_price:
        item.costPrice ?? null,

      mrp:
        item.mrp ?? null,

      stock:
        item.stock ?? 0,

      low_stock_threshold:
        item.lowStockThreshold ?? 5,

      status: "active",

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

  /**
   * Resolve an imported vendor product to the shared catalogue and reuse its
   * existing primary image. The image file is not copied; the vendor listing
   * references the canonical image URL, matching the manual product flow.
   * Image lookup is best-effort and never invalidates a successful import.
   */
  const attachSharedCatalogueImage = async (productId: string, item?: ReviewItem): Promise<boolean> => {
    try {
      // An explicit catalogue image URL is preferred when supplied by the CSV.
      let imageUrl = typeof item?.imageUrl === "string" ? item.imageUrl.trim() : "";
      const universalId = item?.catalogProductId?.trim() || "";

      // Otherwise resolve the existing shared master and its primary image.
      if (!imageUrl) {
        let resolvedUniversalId = universalId;
        if (!resolvedUniversalId) {
          const { data: resolverData, error: resolverError } = await supabase.rpc(
            "resolve_product_master",
            { p_product_id: productId }
          );
          if (resolverError) {
            console.warn("Shared image resolution failed:", resolverError.message);
            return false;
          }
          const resolverResult = Array.isArray(resolverData) ? resolverData[0] : resolverData;
          resolvedUniversalId = resolverResult?.universal_product_id || "";
        }
        if (!resolvedUniversalId) return false;

        const { data: universalProduct, error: universalError } = await supabase
          .from("universal_products")
          .select("image_url")
          .eq("id", resolvedUniversalId)
          .maybeSingle();
        if (universalError) console.warn("Could not read canonical image:", universalError.message);

        imageUrl = typeof universalProduct?.image_url === "string" ? universalProduct.image_url.trim() : "";
        if (!imageUrl) {
          const { data: gallery, error: galleryError } = await supabase
            .from("universal_product_images")
            .select("image_url, is_primary, created_at")
            .eq("universal_product_id", resolvedUniversalId)
            .order("is_primary", { ascending: false })
            .order("created_at", { ascending: true })
            .limit(1);
          if (galleryError) {
            console.warn("Could not read shared image gallery:", galleryError.message);
            return false;
          }
          imageUrl = typeof gallery?.[0]?.image_url === "string" ? gallery[0].image_url.trim() : "";
        }
      }
      if (!imageUrl || !/^https?:\/\//i.test(imageUrl)) return false;

      const { error: imageUpdateError } = await supabase
        .from("products")
        .update({ image_url: imageUrl })
        .eq("id", productId);
      if (imageUpdateError) {
        console.warn("Could not attach catalogue image:", imageUpdateError.message);
        return false;
      }
      return true;
    } catch (error) {
      console.warn("Unexpected shared image lookup error:", error);
      return false;
    }
  };
  const handleImportSelected = async () => {
    const selectedItems = items.filter(item => item.selected && item.status !== "Needs Review");
    if (selectedItems.length === 0) return;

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
        name: item.name?.trim() || "",
        catalogProductId: item.catalogProductId?.trim() || null,
        brand: item.brand?.trim() || null,
        description: item.description?.trim() || null,
        categoryId: item.category || item.categoryId || null,
        sellingPrice: item.sellingPrice != null && Number(item.sellingPrice) > 0
          ? Number(item.sellingPrice)
          : null,
        costPrice: item.costPrice != null ? Number(item.costPrice) : null,
        purchaseRate: item.purchaseRate != null ? Number(item.purchaseRate) : null,
        mrp: item.mrp != null ? Number(item.mrp) : null,
        stock: item.stock != null ? Number(item.stock) : 0,
        imageUrl: item.imageUrl?.trim() || null,
        barcode: item.barcode?.trim() || null,
        sku: item.sku?.trim() || null,
        manufacturer: item.manufacturer?.trim() || null,
        weight: item.weight?.trim() || null,
        unit: item.unit?.trim() || null,
        productVariant: item.variant?.trim() || null,
        packSize: item.packSize?.trim() || null,
        lowStockThreshold: item.lowStockThreshold ?? 5
      });

      // Resolve reordered/known supplier names against the shared master catalogue
      // before importing. A match is accepted only when brand, pack size, unit and
      // variant all match exactly; ambiguous identities remain unmatched.
      const resolvedPayloads = await Promise.all(selectedItems.map(async item => {
        const payload = toPayload(item);
        if (payload.catalogProductId) return payload;

        const { data: matchData, error: matchError } = await supabase.rpc(
          "resolve_vendor_import_master",
          {
            p_name: payload.name,
            p_brand: payload.brand,
            p_pack_size: payload.weight || payload.packSize,
            p_unit: payload.unit,
            p_variant: payload.productVariant
          }
        );

        if (matchError) {
          // Alias lookup is an enhancement; do not block a normal import if
          // the resolver is unavailable. The database import still applies
          // its existing strict matching rules.
          console.warn("Shared catalogue alias lookup failed:", matchError.message);
          return payload;
        }

        const resolved = Array.isArray(matchData) ? matchData[0] : matchData;
        if (resolved?.universal_product_id) {
          return { ...payload, catalogProductId: resolved.universal_product_id };
        }
        return payload;
      }));

      // Keep payloads bounded. Each batch is handled in one database transaction
      // per product, avoiding thousands of individual browser-to-database calls.
      for (let offset = 0; offset < resolvedPayloads.length; offset += 100) {
        const batch = resolvedPayloads.slice(offset, offset + 100);
        const { data, error: batchError } = await supabase.rpc("import_vendor_products_batch", {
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

      // The batch RPC creates/updates listings, but canonical image linking is
      // completed here so an existing master image is attached even when the
      // RPC does not persist the optional imageUrl field.
      const importedNames = Array.from(new Set(selectedItems.map(item => item.name?.trim()).filter((name): name is string => !!name)));
      if (importedNames.length > 0) {
        const { data: vendorProducts, error: vendorProductsError } = await supabase
          .from("products")
          .select("id,name,brand,weight,unit,image_url,barcode,sku,universal_product_id")
          .eq("vendor_id", vendor.id)
          .in("name", importedNames);
        if (vendorProductsError) {
          console.warn("Imported products saved, but image-link verification failed:", vendorProductsError.message);
        } else {
          for (const item of selectedItems) {
            const normalizeMatch = (value: unknown) => String(value || "").trim().toLowerCase().replace(/\s+/g, "");
            const itemBarcode = item.barcode?.trim() || "";
            const itemSku = item.sku?.trim() || "";
            const itemWeight = item.weight || item.packSize || "";
            const matches = (vendorProducts || []).filter((row: any) => {
              // Mirror the database identity rules. A barcode alone is not
              // enough: brand, pack size and unit must agree as well.
              if (itemBarcode) {
                return normalizeMatch(row.barcode) === normalizeMatch(itemBarcode)
                  && normalizeMatch(row.brand) === normalizeMatch(item.brand)
                  && normalizeMatch(row.weight) === normalizeMatch(itemWeight)
                  && normalizeMatch(row.unit) === normalizeMatch(item.unit);
              }
              if (itemSku) return normalizeMatch(row.sku) === normalizeMatch(itemSku);
              return normalizeMatch(row.name) === normalizeMatch(item.name)
                && normalizeMatch(row.brand) === normalizeMatch(item.brand)
                && normalizeMatch(row.weight) === normalizeMatch(itemWeight)
                && normalizeMatch(row.unit) === normalizeMatch(item.unit);
            });

            // Never attach an image when legacy duplicates make the target
            // ambiguous. The listing itself remains safely imported.
            if (matches.length !== 1) continue;
            const target = matches[0];
            if (!target.image_url) {
              await attachSharedCatalogueImage(target.id, item);
            }
          }
        }
      }

      alert(
        `Import complete:\n` +
        `- Added vendor listings: ${totals.added_vendor_listings}\n` +
        `- Updated vendor listings: ${totals.updated_vendor_listings}\n` +
        `- New shared catalogue products: ${totals.new_shared_catalogue_products}\n` +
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
        <div className="p-4 bg-[#FEE2E2] text-[#991B1B] rounded-xl text-sm font-medium border border-[#FEE2E2]">
          {error}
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
              accept=".jpg,.jpeg,.png,.pdf,.csv,text/csv,application/csv,application/vnd.ms-excel"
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

          <div className="flex flex-col sm:flex-row justify-between sm:items-center gap-3">

            <p className="text-xs text-muted-foreground">
              Verify values extracted from the document layout before completing your catalog synchronization.
            </p>

            <div className="flex gap-2">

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
                disabled={
                  items.filter(
                    i => i.selected
                  ).length === 0
                }
                className="h-9 px-4 rounded-lg bg-[#10B981] hover:bg-[#059669] text-white text-sm font-medium flex items-center justify-center gap-2 disabled:opacity-50"
              >
                <Save className="w-4 h-4" />
                Import Selected (
                {items.filter(
                  i => i.selected
                ).length}
                )
              </button>

            </div>
          </div>

          <div className="bg-card rounded-xl border border-border overflow-hidden shadow-sm w-full">

            <div
              ref={topScrollRef}
              onScroll={handleTopScroll}
              className="overflow-x-auto overflow-y-hidden border-b border-border bg-muted/20"
              style={{
                height: "14px"
              }}
            >
              <div
                style={{
                  width: "3100px",
                  height: "1px"
                }}
              />
            </div>

            <div
              ref={bottomScrollRef}
              onScroll={handleBottomScroll}
              className="overflow-x-auto w-full relative"
            >
              <table className="w-full whitespace-nowrap border-collapse">

                <thead>
                  <tr className="border-b border-border bg-muted/40 text-xs font-semibold text-muted-foreground uppercase tracking-wider">

                    <th className="px-4 py-3 text-left w-12 sticky left-0 z-30 bg-card border-r border-border">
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

                    <th className="px-4 py-3 text-left sticky left-[48px] z-30 bg-card border-r border-border min-w-[200px]">
                      Product
                    </th>

                    <th className="px-4 py-3 text-left sticky left-[248px] z-30 bg-card border-r-2 border-border/80 min-w-[170px]">
                      Category
                    </th>

                    {[
                      ["Stock", "stock"],
                      ["Packing", "packSize"],
                      ["HSN Code", "hsnCode"],
                      ["GST %", "gstPercent"],
                      ["GST Slab", "gstSlab"],
                      ["CGST", "cgst"],
                      ["SGST", "sgst"],
                      ["IGST", "igst"],
                      ["Batch No", "batch"],
                      ["Expiry Date", "expiry"],
                      ["Manufacturing Date", "manufacturingDate"],
                      ["Brand", "brand"],
                      ["Manufacturer", "manufacturer"],
                      ["Barcode", "barcode"],
                      ["SKU", "sku"],
                      ["Weight", "weight"],
                      ["Subcategory", "subcategory"],
                      ["Purchase Rate", "purchaseRate"],
                      ["Selling Price", "sellingPrice"],
                      ["MRP", "mrp"]
                    ].map(([label]) => (
                      <th
                        key={label}
                        className="px-4 py-3 text-left min-w-[120px]"
                      >
                        {label}
                      </th>
                    ))}

                    <th className="px-4 py-3 text-left min-w-[120px]">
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

                      <td className="px-4 py-2 sticky left-0 z-20 bg-card border-r border-border">
                        <input
                          type="checkbox"
                          checked={item.status === "Needs Review" ? false : item.selected}
                          disabled={item.status === "Needs Review"}
                          title={item.status === "Needs Review" ? "This document row needs a product name or manual review" : "Select product; missing vendor price or stock keeps the listing inactive"}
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

                      <td className="px-3 py-2 sticky left-[48px] z-20 bg-card border-r border-border">
                        <div className="flex items-center gap-2 min-w-[210px]">
                          <div className="h-12 w-12 shrink-0 overflow-hidden rounded-lg border border-border bg-white flex items-center justify-center">
                            {item.imageUrl ? (
                              <img src={item.imageUrl} alt={item.name || "Product"} loading="lazy" className="h-full w-full object-contain" onError={e => { e.currentTarget.style.display = "none"; }} />
                            ) : (
                              <span className="text-[10px] text-muted-foreground text-center px-1">No image</span>
                            )}
                          </div>
                          <input
                          value={item.name || ""}
                          onChange={e =>
                            updateItemField(
                              item.id,
                              "name",
                              e.target.value
                            )
                          }
                          className={`w-48 h-9 px-2 text-sm border border-transparent hover:border-border rounded-lg bg-background focus:outline-none focus:border-[#10B981]`}
                          />
                        </div>
                      </td>

                      <td className="px-4 py-2 sticky left-[248px] z-20 bg-card border-r-2 border-border/80">
                        <select
                          value={item.category || ""}
                          onChange={e =>
                            updateItemField(
                              item.id,
                              "category",
                              e.target.value
                            )
                          }
                          className="w-40 h-9 px-2 text-sm border border-transparent hover:border-border rounded-lg bg-background focus:outline-none focus:border-[#10B981]"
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
                      </td>

                      <td className="px-4 py-2">
                        <input
                          type="number"
                          value={item.stock ?? ""}
                          onChange={e =>
                            updateItemField(
                              item.id,
                              "stock",
                              e.target.value === ""
                                ? null
                                : Number(
                                    e.target.value
                                  )
                            )
                          }
                          className={inputClass}
                        />
                      </td>

                      <td className="px-4 py-2">
                        <input
                          value={item.packSize || ""}
                          onChange={e =>
                            updateItemField(
                              item.id,
                              "packSize",
                              e.target.value
                            )
                          }
                          className={inputClass}
                        />
                      </td>

                      <td className="px-4 py-2">
                        <input
                          value={
                            item.hsnCode ||
                            item.hsn ||
                            ""
                          }
                          onChange={e =>
                            updateItemField(
                              item.id,
                              "hsnCode",
                              e.target.value
                            )
                          }
                          className={inputClass}
                        />
                      </td>

                      <td className="px-4 py-2">
                        <input
                          type="number"
                          value={
                            item.gstPercent ??
                            item.gst ??
                            ""
                          }
                          onChange={e =>
                            updateItemField(
                              item.id,
                              "gstPercent",
                              e.target.value === ""
                                ? null
                                : Number(
                                    e.target.value
                                  )
                            )
                          }
                          className={inputClass}
                        />
                      </td>

                      {[
                        ["gstSlab", item.gstSlab],
                        ["cgst", item.cgst],
                        ["sgst", item.sgst],
                        ["igst", item.igst],
                        ["batch", item.batch],
                        ["expiry", item.expiry],
                        [
                          "manufacturingDate",
                          item.manufacturingDate
                        ],
                        ["brand", item.brand],
                        [
                          "manufacturer",
                          item.manufacturer
                        ],
                        ["barcode", item.barcode],
                        ["sku", item.sku],
                        ["weight", item.weight],
                        ["subcategory", item.subcategory],
                        ["purchaseRate", item.purchaseRate],
                        ["sellingPrice", item.sellingPrice],
                        ["mrp", item.mrp]
                      ].map(([field, value]) => (
                        <td
                          key={field}
                          className="px-4 py-2"
                        >
                          <input
                            type={
                              [
                                "cgst",
                                "sgst",
                                "igst",
                                "purchaseRate",
                                "sellingPrice",
                                "mrp"
                              ].includes(String(field))
                                ? "number"
                                : "text"
                            }
                            value={
                              value ??
                              ""
                            }
                            onChange={e =>
                              updateItemField(
                                item.id,
                                field as keyof ReviewItem,
                                [
                                  "cgst",
                                  "sgst",
                                  "igst",
                                  "purchaseRate",
                                  "sellingPrice",
                                  "mrp"
                                ].includes(String(field))
                                  ? e.target.value === ""
                                    ? null
                                    : Number(
                                        e.target.value
                                      )
                                  : e.target.value
                              )
                            }
                            className={inputClass}
                          />
                        </td>
                      ))}

                      <td className="px-4 py-2">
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
