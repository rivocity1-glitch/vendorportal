import React, { useState, useEffect, useRef } from "react";
import {
  Upload,
  X,
  ChevronLeft,
  ChevronRight,
  Loader2,
  Sparkles,
  Percent,
  Save,
  Search,
  ExternalLink
} from "lucide-react";
import { supabase } from "../../../lib/supabase";

interface StoreCategory {
  id: string;
  name: string;
  status?: string;
  display_order?: number;
}

interface Props {
  onNavigate: (page: string, params?: any) => void;
  product?: any;
  navigationProducts?: any[];
  productIndex?: number;
}

const gstOptions = [0, 5, 12, 18, 28];
const unitOptions = ["Pcs", "Bottle", "Pack", "Unit", "Set", "Dozen", "Gm", "Kg", "Ml", "Ltr"];

const looseQuantityPresets: Record<string, { min: number; max: number; step: number; label: string }> = {
  Gm: { min: 250, max: 5000, step: 250, label: "grams" },
  Kg: { min: 0.25, max: 5, step: 0.25, label: "kilograms" },
  Ml: { min: 250, max: 5000, step: 250, label: "millilitres" },
  Ltr: { min: 0.25, max: 5, step: 0.25, label: "litres" },
  Pcs: { min: 1, max: 100, step: 1, label: "pieces" },
  Bottle: { min: 1, max: 100, step: 1, label: "bottles" },
  Pack: { min: 1, max: 100, step: 1, label: "packs" },
  Unit: { min: 1, max: 100, step: 1, label: "units" },
  Set: { min: 1, max: 100, step: 1, label: "sets" },
  Dozen: { min: 1, max: 20, step: 1, label: "dozen" }
};

/**
 * Product photos are resized and encoded as WebP in the browser before upload.
 * This reduces Supabase Storage usage while preserving a practical catalogue
 * image resolution. Original files are never modified.
 */
async function compressProductImage(file: File): Promise<Blob> {
  const bitmap = await createImageBitmap(file);
  try {
    const maxDimension = 1400;
    const scale = Math.min(1, maxDimension / Math.max(bitmap.width, bitmap.height));
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Could not prepare product image for upload.");
    context.drawImage(bitmap, 0, 0, width, height);

    const blob = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        result => result ? resolve(result) : reject(new Error("Product image compression failed.")),
        "image/webp",
        0.82
      );
    });
    return blob;
  } finally {
    bitmap.close();
  }
}

export function AddEditProduct({ onNavigate, product, navigationProducts = [], productIndex = 0 }: Props) {
  const hasProductNavigation = Boolean(product && navigationProducts.length > 1);
  const navigateProduct = (nextIndex: number) => {
    const nextProduct = navigationProducts[nextIndex];
    if (!nextProduct) return;
    onNavigate("add-product", {
      product: nextProduct,
      navigationProducts,
      productIndex: nextIndex
    });
  };
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [imageUrl, setImageUrl] = useState("");
  const [imageFile, setImageFile] = useState<File | null>(null);
  const [imageFiles, setImageFiles] = useState<File[]>([]);
  const [existingImageUrls, setExistingImageUrls] = useState<string[]>([]);
  const [isUploading, setIsUploading] = useState(false);
  const [isDragActive, setIsDragActive] = useState(false);
  const [isImageError, setIsImageError] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [imageSearchQuery, setImageSearchQuery] = useState("");
  const [imageSearchResults, setImageSearchResults] = useState<Array<{ name: string; brand: string; image: string; barcode: string; source?: string; sourceUrl?: string; license?: string }>>([]);
  const [isSearchingImages, setIsSearchingImages] = useState(false);
  const [imageSearchMessage, setImageSearchMessage] = useState("");
  const [manualImageUrl, setManualImageUrl] = useState("");
  const [selectedImageSource, setSelectedImageSource] = useState<{ source: string; sourceUrl: string; license: string } | null>(null);
  const [catalogueSearchQuery, setCatalogueSearchQuery] = useState("");
  const [catalogueImageResults, setCatalogueImageResults] = useState<Array<{ id: string; name: string; brand: string | null; source_catalogue_id: string | null; image_url: string }>>([]);
  const [selectedCatalogueProduct, setSelectedCatalogueProduct] = useState<{ id: string; name: string; image_url: string } | null>(null);
  const [isSearchingCatalogue, setIsSearchingCatalogue] = useState(false);

  const [categories, setCategories] = useState<StoreCategory[]>([]);

  const [form, setForm] = useState({
    name: "",
    category_id: "",
    price: "",
    cost_price: "",
    mrp: "",
    gst_slab: "5",
    batch_number: "",
    expiry_date: "",
    weightValue: "",
    weightUnit: "Pcs",
    description: "",
    stock: "",
    sku: "",
    barcode: "",
    is_exclusive: false,
    allow_loose_quantity: false,
    loose_min_quantity: "100",
    loose_max_quantity: "5000",
    loose_step_quantity: "100",
    loose_unit: "Pcs"
  });

  // Hydrate the form whenever the selected product changes, including Previous/Next navigation.
  useEffect(() => {
    if (!product?.id) {
      setForm({ name: "", category_id: "", price: "", cost_price: "", mrp: "", gst_slab: "5", batch_number: "", expiry_date: "", weightValue: "", weightUnit: "Pcs", description: "", stock: "", sku: "", barcode: "", is_exclusive: false, allow_loose_quantity: false, loose_min_quantity: "100", loose_max_quantity: "5000", loose_step_quantity: "100", loose_unit: "Pcs" });
      setImageUrl(""); setImageFiles([]); setImageFile(null); setExistingImageUrls([]); setSelectedImageSource(null);
      return;
    }
    const rawWeight = String(product.weight || "").trim();
    // Legacy catalogue values may contain units in several formats (for example
    // "250 g", "100gm", or "1.5 kg"). Keep the numeric value separate from its unit
    // because weightValue is bound to an HTML number input.
    const weightMatch = rawWeight.match(/^([0-9]+(?:\\.[0-9]+)?)\\s*(kg|g|gm|ml|ltr|l|pcs|bottle|pack|unit|set|dozen)?$/i);
    const weightUnitAliases: Record<string, string> = {
      g: "Gm", gm: "Gm", kg: "Kg", ml: "Ml", l: "Ltr", ltr: "Ltr",
      pcs: "Pcs", bottle: "Bottle", pack: "Pack", unit: "Unit", set: "Set", dozen: "Dozen"
    };
    const parsedWeightValue = weightMatch ? weightMatch[1] : rawWeight.match(/[0-9]+(?:\\.[0-9]+)?/)?.[0] || "";
    const parsedWeightUnit = weightMatch?.[2]
      ? weightUnitAliases[weightMatch[2].toLowerCase()] || "Pcs"
      : "Pcs";
    const rawImages = product.image_url;
    let imageUrls: string[] = [];
    if (typeof rawImages === "string" && rawImages.trim()) {
      try { const parsed = JSON.parse(rawImages); imageUrls = Array.isArray(parsed) ? parsed.filter((value): value is string => typeof value === "string" && /^https?:\/\//i.test(value)) : []; }
      catch { if (/^https?:\/\//i.test(rawImages.trim())) imageUrls = [rawImages.trim()]; }
    } else if (Array.isArray(rawImages)) {
      imageUrls = rawImages.filter((value): value is string => typeof value === "string" && /^https?:\/\//i.test(value));
    }
    setForm({
      name: String(product.name || ""), category_id: String(product.category_id || ""),
      price: product.price == null ? "" : String(product.price), cost_price: product.cost_price == null ? "" : String(product.cost_price), mrp: product.mrp == null ? "" : String(product.mrp),
      gst_slab: String(product.gst_slab ?? "5").replace(/%/g, "").trim() || "5",
      batch_number: String(product.batch_number || ""), expiry_date: product.expiry_date ? String(product.expiry_date).slice(0, 10) : "",
      weightValue: parsedWeightValue,
      weightUnit: parsedWeightUnit,
      description: String(product.description || ""), stock: product.stock == null ? "" : String(product.stock), sku: String(product.sku || ""), barcode: String(product.barcode || ""),
      is_exclusive: product.is_exclusive === true, allow_loose_quantity: product.allow_loose_quantity === true,
      loose_min_quantity: product.loose_min_quantity == null ? "100" : String(product.loose_min_quantity),
      loose_max_quantity: product.loose_max_quantity == null ? "5000" : String(product.loose_max_quantity),
      loose_step_quantity: product.loose_step_quantity == null ? "100" : String(product.loose_step_quantity), loose_unit: String(product.loose_unit || "Pcs")
    });
    setExistingImageUrls(imageUrls); setImageUrl(imageUrls[0] || ""); setImageFiles([]); setImageFile(null);
    setImageSearchQuery(""); setImageSearchResults([]); setImageSearchMessage(""); setManualImageUrl(""); setSelectedImageSource(null); setIsImageError(false);
  }, [product?.id]);
  useEffect(() => {
    let cancelled = false;
    const fetchCategories = async () => {
      try {
        const { data, error } = await supabase
          .from("product_categories")
          .select("id, name, status, display_order")
          .eq("status", "active")
          .order("display_order", { ascending: true })
          .order("name", { ascending: true });
        if (error) {
          console.error("Failed to load product categories:", error);
          return;
        }
        if (!cancelled) setCategories(data || []);
      } catch (err) {
        console.error("Category loading exception:", err);
      }
    };
    fetchCategories();
    return () => { cancelled = true; };
  }, []);

  const searchSharedCatalogueImages = async () => {
    const query = (catalogueSearchQuery || form.name).trim();
    if (!query) return;
    setIsSearchingCatalogue(true);
    setCatalogueImageResults([]);
    try {
      const safeQuery = query.replace(/[%_,]/g, " ");
      const { data, error } = await supabase.from("universal_products")
        .select("id,name,brand,source_catalogue_id,image_url")
        .or(`name.ilike.%${safeQuery}%,brand.ilike.%${safeQuery}%,source_catalogue_id.ilike.%${safeQuery}%`)
        .order("name", { ascending: true }).limit(50);
      if (error) throw error;

      const masters = data || [];
      const galleryImageByMaster = new Map<string, string>();
      const masterIds = masters.map((row: any) => row.id).filter(Boolean);
      if (masterIds.length > 0) {
        const { data: galleryRows, error: galleryError } = await supabase
          .from("universal_product_images")
          .select("universal_product_id,image_url,is_primary,created_at")
          .in("universal_product_id", masterIds)
          .order("is_primary", { ascending: false })
          .order("created_at", { ascending: true });
        if (galleryError) throw galleryError;
        for (const row of galleryRows || []) {
          const url = typeof row.image_url === "string" ? row.image_url.trim() : "";
          if (url && /^https?:\/\//i.test(url) && !galleryImageByMaster.has(row.universal_product_id)) {
            galleryImageByMaster.set(row.universal_product_id, url);
          }
        }
      }

      const results = masters.map((row: any) => {
        const canonicalUrl = typeof row.image_url === "string" ? row.image_url.trim() : "";
        const imageUrl = canonicalUrl && /^https?:\/\//i.test(canonicalUrl)
          ? canonicalUrl
          : galleryImageByMaster.get(row.id) || "";
        return { ...row, image_url: imageUrl };
      }).filter((row: any) => !!row.image_url);

      setCatalogueImageResults(results as any);
      if (!results.length) setImageSearchMessage("No image-bearing Rivo catalogue products found. Try a shorter product name or RC code.");
    } catch (error: any) {
      setImageSearchMessage(error?.message || "Could not search the Rivo shared catalogue.");
    } finally { setIsSearchingCatalogue(false); }
  };

  const selectSharedCatalogueImage = (result: { id: string; name: string; image_url: string }) => {
    setSelectedCatalogueProduct({ id: result.id, name: result.name, image_url: result.image_url });
    setImageFiles([]); setImageFile(null); setExistingImageUrls([]);
    setImageUrl(result.image_url);
    setSelectedImageSource({ source: "Rivo Shared Catalogue", sourceUrl: result.image_url, license: "Existing approved Rivo catalogue image" });
    setIsImageError(false);
    setImageSearchMessage(`Selected the existing Rivo catalogue image for ${result.name}. The vendor listing will link to this master product.`);
  };

  const searchProductImages = async () => {
    const query = (imageSearchQuery || form.name).trim();
    if (!query) {
      setImageSearchMessage("Enter a product name first.");
      return;
    }

    setIsSearchingImages(true);
    setImageSearchMessage("Searching product catalogs and open image collections…");
    setImageSearchResults([]);

    const catalogs = [
      { name: "Open Food Facts", base: "https://world.openfoodfacts.org" },
      { name: "Open Products Facts", base: "https://world.openproductsfacts.org" },
      { name: "Open Beauty Facts", base: "https://world.openbeautyfacts.org" },
      { name: "Open Pet Food Facts", base: "https://world.openpetfoodfacts.org" }
    ];
    const fields = "product_name,product_name_en,brands,code,image_front_url,image_url";

    const searchCatalog = async (catalog: { name: string; base: string }) => {
      const endpoints = [
        `${catalog.base}/api/v2/search?${new URLSearchParams({ search_terms: query, page_size: "12", fields }).toString()}`,
        `${catalog.base}/cgi/search.pl?${new URLSearchParams({ search_terms: query, search_simple: "1", action: "process", json: "1", page_size: "12", fields }).toString()}`
      ];
      for (const endpoint of endpoints) {
        try {
          const controller = new AbortController();
          const timeoutId = window.setTimeout(() => controller.abort(), 6000);
          let response: Response;
          try {
            response = await fetch(endpoint, { headers: { Accept: "application/json" }, signal: controller.signal });
          } finally {
            window.clearTimeout(timeoutId);
          }
          if (!response.ok) continue;
          const data = await response.json();
          const products = Array.isArray(data.products) ? data.products : [];
          const results = products.map((item: any) => ({
            name: String(item.product_name || item.product_name_en || "").trim(),
            brand: String(item.brands || "").trim(),
            image: String(item.image_front_url || item.image_url || "").trim(),
            barcode: String(item.code || "").trim(),
            source: catalog.name,
            sourceUrl: item.code ? `https://world.openfoodfacts.org/product/${encodeURIComponent(String(item.code))}` : catalog.base
          })).filter((item: any) => item.name && (item.image.startsWith("https://") || item.image.startsWith("http://")));
          if (results.length) return results;
        } catch {
          // Try the next endpoint/catalog rather than failing the entire search.
        }
      }
      return [];
    };

    const searchCommons = async () => {
      const params = new URLSearchParams({
        action: "query",
        generator: "search",
        gsrsearch: `${query} product packaging`,
        gsrnamespace: "6",
        gsrlimit: "20",
        prop: "imageinfo",
        iiprop: "url|extmetadata",
        iiurlwidth: "500",
        format: "json",
        origin: "*"
      });
      const controller = new AbortController();
      const timeoutId = window.setTimeout(() => controller.abort(), 8000);
      try {
        const response = await fetch(`https://commons.wikimedia.org/w/api.php?${params.toString()}`, {
          headers: { Accept: "application/json" },
          signal: controller.signal
        });
        if (!response.ok) return [];
        const data = await response.json();
        return Object.values(data.query?.pages || {}).map((page: any) => {
          const info = page.imageinfo?.[0];
          const meta = info?.extmetadata || {};
          const plain = (value: any) => String(value?.value || "").replace(/<[^>]*>/g, "").trim();
          return {
            name: String(page.title || "").replace(/^File:/, "").replace(/_/g, " "),
            brand: "",
            image: String(info?.thumburl || info?.url || ""),
            barcode: "",
            source: "Wikimedia Commons",
            sourceUrl: String(info?.descriptionurl || `https://commons.wikimedia.org/wiki/${encodeURIComponent(page.title || "")}`),
            license: [plain(meta.LicenseShortName), plain(meta.Artist)].filter(Boolean).join(" · ")
          };
        }).filter((item: any) => item.name && (item.image.startsWith("https://") || item.image.startsWith("http://")));
      } catch {
        return [];
      } finally {
        window.clearTimeout(timeoutId);
      }
    };

    const searchOpenverse = async () => {
      const params = new URLSearchParams({
        q: query,
        page_size: "20",
        mature: "false",
        fields: "title,creator,creator_url,license,license_version,foreign_landing_url,thumbnail, url"
      });
      const controller = new AbortController();
      const timeoutId = window.setTimeout(() => controller.abort(), 8000);
      try {
        const response = await fetch(`https://api.openverse.org/v1/images/?${params.toString()}`, {
          headers: { Accept: "application/json" },
          signal: controller.signal
        });
        if (!response.ok) return [];
        const data = await response.json();
        return (Array.isArray(data.results) ? data.results : []).map((item: any) => ({
          name: String(item.title || query).trim(),
          brand: String(item.creator || "").trim(),
          image: String(item.thumbnail || item.url || "").trim(),
          barcode: "",
          source: "Openverse",
          sourceUrl: String(item.foreign_landing_url || item.url || ""),
          license: [String(item.license || "").toUpperCase(), String(item.license_version || ""), item.creator ? `by ${item.creator}` : ""].filter(Boolean).join(" · ")
        })).filter((item: any) => item.name && (item.image.startsWith("https://") || item.image.startsWith("http://")));
      } catch {
        return [];
      } finally {
        window.clearTimeout(timeoutId);
      }
    };

    try {
      // Search catalogs and open-licensed image sources together; users can select an image in this form.
      const catalogPromise = Promise.all(catalogs.map(searchCatalog)).then(groups => groups.flat());
      const [catalogResults, commonsResults, openverseResults] = await Promise.all([
        catalogPromise,
        searchCommons(),
        searchOpenverse()
      ]);
      const seen = new Set<string>();
      const combined = [...catalogResults, ...commonsResults, ...openverseResults].filter((item: any) => {
        const key = item.image.split("?")[0];
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      }).slice(0, 24);

      setImageSearchResults(combined);
      setImageSearchMessage(
        combined.length
          ? `Found ${combined.length} image options. Select an image here to preview it, then save the product; check the source and license before use.`
          : "No images were returned by the available sources. Try a shorter query, paste a direct image URL, or upload a photo."
      );
    } catch (error) {
      console.error("Product image search failed:", error);
      setImageSearchMessage("Image search could not finish. Try again, search the web, paste a direct image URL, or upload a photo.");
    } finally {
      setIsSearchingImages(false);
    }
  };

  const selectCatalogImage = (result: { name: string; brand: string; image: string; barcode: string; source?: string; sourceUrl?: string; license?: string }) => {
    setImageFiles([]);
    setImageFile(null);
    setExistingImageUrls([]);
    setImageUrl(result.image);
    setSelectedImageSource({ source: result.source || "External image", sourceUrl: result.sourceUrl || result.image, license: (result as any).license || "" });
    setIsImageError(false);
    if (result.barcode && !form.barcode.trim()) handleField("barcode", result.barcode);
    setImageSearchMessage(`Selected image for ${result.name}${result.source ? ` · ${result.source}` : ""}. Save the product to keep it.`);
  };

  const handleField = (key: string, value: string) => {
    setForm(current => ({ ...current, [key]: value }));
  };

  const validateAndSetImages = (files: File[]) => {
    const selected = files.filter(Boolean).slice(0, 5);
    if (!selected.length) return;
    const validTypes = ["image/jpeg", "image/jpg", "image/png", "image/webp"];
    if (selected.some(file => !validTypes.includes(file.type) || file.size > 5 * 1024 * 1024)) {
      alert("Each product image must be JPG, JPEG, PNG, or WEBP and under 5MB.");
      return;
    }
    setExistingImageUrls([]);
    setSelectedImageSource(null);
    setImageFiles(selected);
    setImageFile(selected[0]);
    setImageUrl(URL.createObjectURL(selected[0]));
    setIsImageError(false);
  };

  const handleRemoveSelectedImage = (index: number) => {
    const next = imageFiles.filter((_, i) => i !== index);
    setImageFiles(next);
    setImageFile(next[0] || null);
    setImageUrl(next[0] ? URL.createObjectURL(next[0]) : "");
    setIsImageError(false);
  };

  const handleDrag = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (e.type === "dragenter" || e.type === "dragover") setIsDragActive(true);
    else if (e.type === "dragleave") setIsDragActive(false);
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragActive(false);
    if (e.dataTransfer.files && e.dataTransfer.files.length) validateAndSetImages(Array.from(e.dataTransfer.files));
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files.length) validateAndSetImages(Array.from(e.target.files));
  };

  const handleRemoveImage = () => {
    setImageUrl("");
    setImageFile(null);
    setImageFiles([]);
    setExistingImageUrls([]);
    setSelectedImageSource(null);
    setIsImageError(false);
    if (fileInputRef.current) fileInputRef.current.value = "";
  };

  /**
   * Keep each vendor's own gallery on products.image_url. When the shared
   * catalogue has no image, register the vendor's first image as its initial
   * shared primary image. Existing canonical images are never overwritten by
   * another vendor's upload.
   */
  // Link the vendor listing to the shared master catalogue. Vendor image URLs
  // remain on the listing, while eligible Supabase product-image URLs are also
  // referenced from the universal product's shared gallery.
  const resolveUniversalProduct = async (productId: string): Promise<string | null> => {
    const { error } = await supabase.rpc("resolve_product_master", {
      p_product_id: productId
    });
    if (error) {
      throw new Error(`Product saved, but catalogue matching failed: ${error.message}`);
    }

    const { data, error: linkError } = await supabase
      .from("products")
      .select("universal_product_id")
      .eq("id", productId)
      .single();
    if (linkError) {
      throw new Error(`Product saved, but its shared catalogue link could not be loaded: ${linkError.message}`);
    }
    return data?.universal_product_id || null;
  };


  const handleSaveProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.name.trim() || !form.category_id || !form.price || !form.cost_price || !form.mrp || !form.stock) {
      alert("Please fill in all required fields.");
      return;
    }

    const selectedCategory = categories.find(category => category.id === form.category_id);
    if (!selectedCategory) {
      alert("Selected category is no longer active. Please select a valid category.");
      return;
    }

    const selectedCategoryName = selectedCategory.name.trim();
    if (selectedCategoryName === "Medical" && (!form.batch_number.trim() || !form.expiry_date.trim())) {
      alert("Batch Number and Expiry Date are strictly required for products under the Medical category.");
      return;
    }

    try {
      setIsSubmitting(true);
      const { data: authData } = await supabase.auth.getUser();
      if (!authData?.user) throw new Error("User session not found.");

      const { data: vendor, error: vendorErr } = await supabase
        .from("vendors")
        .select("id")
        .eq("auth_user_id", authData.user.id)
        .single();
      if (vendorErr || !vendor) throw new Error("Vendor profile missing.");

      const editingId = product?.id;
      if (!editingId) {
        const { data: existingProd, error: checkErr } = await supabase
          .from("products").select("id").eq("vendor_id", vendor.id).ilike("name", form.name.trim()).maybeSingle();
        if (checkErr) throw checkErr;
        if (existingProd) {
          alert("Product already exists. Please edit the existing product.");
          setIsSubmitting(false);
          return;
        }
      } else {
        const { data: conflictingProd, error: checkErr } = await supabase
          .from("products").select("id").eq("vendor_id", vendor.id).ilike("name", form.name.trim()).neq("id", editingId).maybeSingle();
        if (checkErr) throw checkErr;
        if (conflictingProd) {
          alert("Product already exists. Please edit the existing product.");
          setIsSubmitting(false);
          return;
        }
      }

      // Keep the current vendor gallery intact when editing. A selected external
      // image is represented as a one-image vendor gallery; uploaded files are
      // handled after the universal product has been resolved.
      const retainedImageUrls = imageFiles.length
        ? []
        : existingImageUrls.length
          ? existingImageUrls
          : imageUrl
            ? [imageUrl]
            : [];
      const finalImageUrl = imageFiles.length
        ? null
        : retainedImageUrls.length
          ? JSON.stringify(retainedImageUrls)
          : null;

      const finalWeightString = form.weightValue.trim() ? `${form.weightValue.trim()} ${form.weightUnit}` : null;
      const numericGst = parseFloat(form.gst_slab) || 0;
      const loosePreset = looseQuantityPresets[form.loose_unit] || looseQuantityPresets.Pcs;
      const looseMin = loosePreset.min;
      const looseMax = loosePreset.max;
      const looseStep = loosePreset.step;

      const productPayload = {
        name: form.name.trim(),
        category_id: selectedCategory.id,
        price: parseFloat(form.price),
        cost_price: parseFloat(form.cost_price),
        mrp: parseFloat(form.mrp),
        gst_slab: `${numericGst}%`,
        gst_rate: numericGst,
        batch_number: form.batch_number || null,
        expiry_date: form.expiry_date || null,
        weight: finalWeightString,
        description: form.description || null,
        stock: parseInt(form.stock) || 0,
        image_url: finalImageUrl || null,
        is_exclusive: form.is_exclusive,
        allow_loose_quantity: form.allow_loose_quantity,
        loose_min_quantity: form.allow_loose_quantity ? looseMin : null,
        loose_max_quantity: form.allow_loose_quantity ? looseMax : null,
        loose_step_quantity: form.allow_loose_quantity ? looseStep : null,
        loose_unit: form.allow_loose_quantity ? form.loose_unit : null,
        vendor_id: vendor.id,
        sku: form.sku || null,
        barcode: form.barcode || null,
      };

      let savedProductId: string;
      if (editingId) {
        const { error } = await supabase.from("products").update(productPayload).eq("id", editingId);
        if (error) {
          if (error.code === "23505") {
            alert("Product already exists. Please edit the existing product.");
            setIsSubmitting(false);
            return;
          }
          throw error;
        }
        savedProductId = editingId;
      } else {
        const { data: insertedProduct, error } = await supabase.from("products").insert([productPayload]).select("id").single();
        if (error) {
          if (error.code === "23505") {
            alert("Product already exists. Please edit the existing product.");
            setIsSubmitting(false);
            return;
          }
          throw error;
        }
        if (!insertedProduct?.id) throw new Error("Product was created but its ID could not be retrieved.");
        savedProductId = insertedProduct.id;
      }

      const universalProductId = selectedCatalogueProduct?.id || await resolveUniversalProduct(savedProductId);
      if (selectedCatalogueProduct?.id) {
        const { error: catalogueLinkError } = await supabase.from("products").update({
          universal_product_id: selectedCatalogueProduct.id,
          ...(imageFiles.length === 0 && retainedImageUrls.length === 0 ? { image_url: selectedCatalogueProduct.image_url } : {})
        }).eq("id", savedProductId);
        if (catalogueLinkError) throw new Error(`Product saved, but shared catalogue image linking failed: ${catalogueLinkError.message}`);
      }

      let uploadedVendorImageUrls: string[] = [];
      if (imageFiles.length > 0) {
        setIsUploading(true);
        for (const file of imageFiles.slice(0, 5)) {
          const optimizedFile = await compressProductImage(file);
          const objectPath = `vendor-products/${vendor.id}/${savedProductId}/${crypto.randomUUID()}.webp`;
          const { error: uploadError } = await supabase.storage
            .from("product-images")
            .upload(objectPath, optimizedFile, {
              upsert: false,
              contentType: "image/webp",
              cacheControl: "31536000"
            });
          if (uploadError) throw uploadError;
          uploadedVendorImageUrls.push(
            supabase.storage.from("product-images").getPublicUrl(objectPath).data.publicUrl
          );
        }

        const { error: galleryUpdateError } = await supabase
          .from("products")
          .update({ image_url: JSON.stringify(uploadedVendorImageUrls) })
          .eq("id", savedProductId);
        if (galleryUpdateError) throw galleryUpdateError;
        setExistingImageUrls(uploadedVendorImageUrls);
        setImageUrl(uploadedVendorImageUrls[0] || "");
      }

      // Publish URL references into the existing shared gallery. The physical
      // files remain in Supabase Storage once; other vendors reuse these URLs.
      if (universalProductId) {
        try {
          const { data: sharedRows, error: sharedReadError } = await supabase
            .from("universal_product_images")
            .select("image_url, is_primary, created_at")
            .eq("universal_product_id", universalProductId)
            .order("is_primary", { ascending: false })
            .order("created_at", { ascending: true });

          if (sharedReadError) throw sharedReadError;

          const currentSharedRows = sharedRows || [];
          const currentSharedUrls = currentSharedRows
            .map((row: any) => String(row.image_url || "").trim())
            .filter((url: string) => url.startsWith("https://") || url.startsWith("http://"));

          const vendorHasImages = imageFiles.length > 0
            ? uploadedVendorImageUrls.length > 0
            : retainedImageUrls.length > 0;

          // Only share files uploaded into Rivo's own product-images bucket.
          // External catalogue/manual URLs remain vendor-specific unless separately approved.
          const candidateUrls = (imageFiles.length > 0
            ? uploadedVendorImageUrls
            : retainedImageUrls
          ).filter(url => url.includes(`/object/public/product-images/vendor-products/${vendor.id}/${savedProductId}/`));

          const newSharedUrls = candidateUrls.filter(
            (url, index) =>
              (url.startsWith("https://") || url.startsWith("http://")) &&
              !currentSharedUrls.includes(url) &&
              candidateUrls.indexOf(url) === index
          );

          const slotsAvailable = Math.max(0, 5 - currentSharedRows.length);
          const urlsToShare = newSharedUrls.slice(0, slotsAvailable);

          if (urlsToShare.length > 0) {
            const hasPrimary = currentSharedRows.some((row: any) => row.is_primary === true);
            const { error: sharedInsertError } = await supabase
              .from("universal_product_images")
              .insert(urlsToShare.map((url, index) => ({
                universal_product_id: universalProductId,
                image_url: url,
                is_primary: !hasPrimary && index === 0,
                source: "vendor",
                created_by: authData.user.id
              })));

            if (sharedInsertError) throw sharedInsertError;
          }

          // When a vendor has not supplied an image, reuse the shared URLs.
          // This stores only references in products.image_url, not duplicate files.
          if (!vendorHasImages) {
            const { data: universalProductData, error: universalReadError } = await supabase
              .from("universal_products")
              .select("image_url")
              .eq("id", universalProductId)
              .maybeSingle();

            if (universalReadError) throw universalReadError;

            const refreshedUrls = [
              ...currentSharedUrls,
              ...urlsToShare
            ].filter((url, index, all) => all.indexOf(url) === index);

            const fallbackUrl = refreshedUrls.length
              ? JSON.stringify(refreshedUrls.slice(0, 5))
              : universalProductData?.image_url || null;

            if (fallbackUrl) {
              const { error: fallbackUpdateError } = await supabase
                .from("products")
                .update({ image_url: fallbackUrl })
                .eq("id", savedProductId);
              if (fallbackUpdateError) throw fallbackUpdateError;
            }
          }
        } catch (sharedImageError: any) {
          // Product data and the vendor upload remain saved if publishing the
          // optional shared reference fails. Log clearly for follow-up.
          console.error("Product saved, but shared image reuse could not be updated:", sharedImageError);
          alert("Product saved, but its image could not be added to the shared catalogue. Edit and save the product again to retry.");
        }
      }

      onNavigate("products");
    } catch (err: any) {
      console.error("Product preservation exception:", err);
      alert(`Operation failed: ${err.message || err}`);
    } finally {
      setIsSubmitting(false);
      setIsUploading(false);
    }
  };

  const sellPriceNum = parseFloat(form.price) || 0;
  const costPriceNum = parseFloat(form.cost_price) || 0;
  const gstPercent = parseFloat(form.gst_slab) || 0;
  const taxableSellingPrice = sellPriceNum / (1 + gstPercent / 100);
  const netProfit = costPriceNum > 0 && sellPriceNum > 0 ? taxableSellingPrice - costPriceNum : 0;
  const profitPercentage = costPriceNum > 0 ? (netProfit / costPriceNum) * 100 : 0;
  const selectedCategoryName = categories.find(category => category.id === form.category_id)?.name || "";

  return (
    <div className="p-4 lg:p-6 max-w-5xl mx-auto space-y-5">
      <div className="sticky top-0 z-30 -mx-4 lg:-mx-6 px-4 lg:px-6 py-3 bg-background/95 backdrop-blur border-b border-border flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <button type="button" onClick={() => onNavigate("products")} className="w-9 h-9 shrink-0 rounded-lg border border-border flex items-center justify-center hover:bg-muted text-muted-foreground hover:text-foreground transition-all" aria-label="Back to products"><ChevronLeft className="w-4 h-4" /></button>
          <div className="min-w-0">
            <h1 className="text-lg font-bold text-foreground">{product ? "Edit Product" : "Add New Product"}</h1>
            <p className="text-xs text-muted-foreground truncate">{product ? form.name || "Update product details" : "Add an item to your store catalogue"}</p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          {hasProductNavigation && (
            <>
              <span className="hidden sm:inline text-xs text-muted-foreground tabular-nums">{productIndex + 1} of {navigationProducts.length}</span>
              <button type="button" onClick={() => navigateProduct(productIndex - 1)} disabled={productIndex <= 0 || isSubmitting} className="h-9 px-3 rounded-lg border border-border bg-card text-xs font-medium flex items-center gap-1 disabled:opacity-40 disabled:cursor-not-allowed hover:bg-muted" aria-label="Previous product"><ChevronLeft className="w-4 h-4" /><span className="hidden sm:inline">Previous</span></button>
              <button type="button" onClick={() => navigateProduct(productIndex + 1)} disabled={productIndex >= navigationProducts.length - 1 || isSubmitting} className="h-9 px-3 rounded-lg border border-border bg-card text-xs font-medium flex items-center gap-1 disabled:opacity-40 disabled:cursor-not-allowed hover:bg-muted" aria-label="Next product"><span className="hidden sm:inline">Next</span><ChevronRight className="w-4 h-4" /></button>
            </>
          )}
          <button type="submit" form="product-edit-form" disabled={isSubmitting || isUploading} className="h-9 px-4 rounded-lg bg-[#10B981] hover:bg-[#059669] text-white text-xs sm:text-sm font-semibold flex items-center justify-center gap-2 transition-colors disabled:opacity-50 disabled:cursor-not-allowed whitespace-nowrap">
            {isSubmitting ? <><Loader2 className="w-4 h-4 animate-spin" />Saving…</> : <><Save className="w-4 h-4" />{product ? "Update Product" : "Save Product"}</>}
          </button>
        </div>
      </div>

      <form id="product-edit-form" onSubmit={handleSaveProduct} className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 space-y-4">
          <div className="bg-card border border-border rounded-xl p-4 space-y-4 shadow-sm">
            <div>
              <label className="block text-xs font-semibold text-muted-foreground mb-1 uppercase tracking-wider">Product Name *</label>
              <input type="text" required placeholder="e.g., Amul Full Cream Milk 1L" value={form.name} onChange={e => handleField("name", e.target.value)} className="w-full h-10 px-3 text-sm border border-border rounded-lg bg-background focus:outline-none focus:border-[#10B981] focus:ring-2 focus:ring-[#10B981]/10" />
            </div>
            <div>
              <label className="block text-xs font-semibold text-muted-foreground mb-1 uppercase tracking-wider">Category *</label>
              <select required value={form.category_id} onChange={e => handleField("category_id", e.target.value)} className="w-full h-10 px-3 text-sm border border-border rounded-lg bg-background focus:outline-none focus:border-[#10B981]">
                <option value="" disabled>{categories.length === 0 ? "Loading categories..." : "Select category"}</option>
                {categories.map(category => <option key={category.id} value={category.id}>{category.name}</option>)}
              </select>
            </div>
            <div className="grid grid-cols-3 gap-3">
              <div><label className="block text-xs font-semibold text-muted-foreground mb-1 uppercase tracking-wider">Wholesale (Cost) *</label><input type="number" step="0.01" required placeholder="0.00" value={form.cost_price} onChange={e => handleField("cost_price", e.target.value)} className="w-full h-10 px-3 text-sm border border-border rounded-lg bg-background focus:outline-none focus:border-[#10B981]" /></div>
              <div><label className="block text-xs font-semibold text-muted-foreground mb-1 uppercase tracking-wider">Selling Price *</label><input type="number" step="0.01" required placeholder="0.00" value={form.price} onChange={e => handleField("price", e.target.value)} className="w-full h-10 px-3 text-sm border border-border rounded-lg bg-background focus:outline-none focus:border-[#10B981]" /></div>
              <div><label className="block text-xs font-semibold text-muted-foreground mb-1 uppercase tracking-wider">MRP *</label><input type="number" step="0.01" required placeholder="0.00" value={form.mrp} onChange={e => handleField("mrp", e.target.value)} className="w-full h-10 px-3 text-sm border border-border rounded-lg bg-background focus:outline-none focus:border-[#10B981]" /></div>
            </div>
            <div><label className="block text-xs font-semibold text-muted-foreground mb-1 uppercase tracking-wider">GST Slab *</label><select value={form.gst_slab} onChange={e => handleField("gst_slab", e.target.value)} className="w-full h-10 px-3 text-sm border border-border rounded-lg bg-background focus:outline-none focus:border-[#10B981]">{gstOptions.map(rate => <option key={rate} value={rate}>{rate}% GST slab</option>)}</select></div>
          </div>

          <div className="bg-card border border-border rounded-xl p-4 space-y-4 shadow-sm">
            <h3 className="text-xs font-bold text-muted-foreground uppercase tracking-wider border-b border-border pb-1">Logistics / Expiry Attributes</h3>
            <div className="grid grid-cols-2 gap-3">
              <div><label className="block text-xs font-medium text-muted-foreground mb-1">Batch Number {selectedCategoryName === "Medical" && "*"}</label><input type="text" placeholder={selectedCategoryName === "Medical" ? "Required batch code" : "Optional batch code"} value={form.batch_number} onChange={e => handleField("batch_number", e.target.value)} className="w-full h-9 px-3 text-xs border border-border rounded-lg bg-background" /></div>
              <div><label className="block text-xs font-medium text-muted-foreground mb-1">Expiry Date {selectedCategoryName === "Medical" && "*"}</label><input type="date" value={form.expiry_date} onChange={e => handleField("expiry_date", e.target.value)} className="w-full h-9 px-3 text-xs border border-border rounded-lg bg-background" /></div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div><label className="block text-xs font-medium text-muted-foreground mb-1">Pack size / selling unit</label><div className="flex items-center gap-1"><input type="number" step="any" placeholder="e.g. 500" value={form.weightValue} onChange={e => handleField("weightValue", e.target.value)} className="flex-1 h-9 px-3 text-xs border border-border rounded-lg bg-background focus:outline-none focus:border-[#10B981]" /><select value={form.weightUnit} onChange={e => handleField("weightUnit", e.target.value)} className="w-20 h-9 px-1 text-xs border border-border rounded-lg bg-background focus:outline-none focus:border-[#10B981]">{unitOptions.map(unit => <option key={unit} value={unit}>{unit}</option>)}</select></div></div>
              <div><label className="block text-xs font-medium text-muted-foreground mb-1">Stock Quantity *</label><input type="number" required placeholder="0" value={form.stock} onChange={e => handleField("stock", e.target.value)} className="w-full h-9 px-3 text-xs border border-border rounded-lg bg-background" /></div>
            </div>
            <div className="rounded-xl border border-border p-3 space-y-3">
              <label className="flex items-center gap-2 text-xs font-semibold"><input type="checkbox" checked={form.is_exclusive} onChange={e => setForm(current => ({ ...current, is_exclusive: e.target.checked }))} /> Mark as RivoCity Exclusive</label>
              <p className="text-[10px] text-muted-foreground">Exclusive products receive a visible badge on customer product cards and details.</p>
              <div className="rounded-xl border border-emerald-200 bg-emerald-50/60 dark:bg-emerald-950/20 dark:border-emerald-900 p-3 space-y-3">
                <label className="flex items-start gap-2.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={form.allow_loose_quantity}
                    onChange={e => {
                      const enabled = e.target.checked;
                      const preset = looseQuantityPresets[form.loose_unit] || looseQuantityPresets.Pcs;
                      setForm(current => ({
                        ...current,
                        allow_loose_quantity: enabled,
                        ...(enabled ? {
                          loose_min_quantity: String(preset.min),
                          loose_max_quantity: String(preset.max),
                          loose_step_quantity: String(preset.step)
                        } : {})
                      }));
                    }}
                    className="mt-0.5 accent-emerald-600"
                  />
                  <span>
                    <span className="block text-sm font-bold text-foreground">Let customers choose the quantity</span>
                    <span className="block text-xs text-muted-foreground mt-0.5">For loose items like wheat, rice, dal and oil.</span>
                  </span>
                </label>
                {form.allow_loose_quantity && <>
                  <div>
                    <label className="block text-xs font-semibold text-foreground mb-1.5">Sell by</label>
                    <select
                      value={form.loose_unit}
                      onChange={e => {
                        const unit = e.target.value;
                        const preset = looseQuantityPresets[unit] || looseQuantityPresets.Pcs;
                        setForm(current => ({
                          ...current,
                          loose_unit: unit,
                          loose_min_quantity: String(preset.min),
                          loose_max_quantity: String(preset.max),
                          loose_step_quantity: String(preset.step)
                        }));
                      }}
                      className="w-full h-10 px-3 text-sm border border-border rounded-lg bg-background"
                    >
                      <option value="Gm">Grams (g)</option>
                      <option value="Kg">Kilograms (kg)</option>
                      <option value="Ml">Millilitres (ml)</option>
                      <option value="Ltr">Litres (L)</option>
                      <option value="Pcs">Pieces</option>
                      <option value="Bottle">Bottles</option>
                      <option value="Pack">Packs</option>
                      <option value="Unit">Units</option>
                      <option value="Set">Sets</option>
                      <option value="Dozen">Dozen</option>
                    </select>
                  </div>
                  <p className="text-xs text-emerald-800 dark:text-emerald-300">
                    Customers can order {looseQuantityPresets[form.loose_unit]?.min}–{looseQuantityPresets[form.loose_unit]?.max} {looseQuantityPresets[form.loose_unit]?.label}, with automatic quantity steps. You can change this later by selecting a different unit.
                  </p>
                </>}
              </div>
            </div>
            <div><label className="block text-xs font-medium text-muted-foreground mb-1">Description</label><textarea rows={2} placeholder="Describe the product..." value={form.description} onChange={e => handleField("description", e.target.value)} className="w-full p-3 text-xs border border-border rounded-lg bg-background resize-none" /></div>
          </div>
        </div>

        <div className="space-y-4">
          <div className="bg-card border border-border rounded-xl p-4 shadow-sm space-y-3">
            <h3 className="text-xs font-bold text-muted-foreground uppercase tracking-wider flex items-center gap-2"><Upload className="w-4 h-4 text-[#10B981]" />Product Media</h3>
            <input type="file" ref={fileInputRef} onChange={handleFileChange} multiple accept="image/jpeg, image/jpg, image/png, image/webp" className="hidden" />

            {imageUrl && !isImageError ? (
              <div className="space-y-3">
                <div className="relative group rounded-xl border border-border overflow-hidden bg-muted aspect-square w-full max-w-[240px] mx-auto">
                  <img src={imageUrl} alt="Product Preview" onError={() => setIsImageError(true)} className="w-full h-full object-contain" />
                  <button type="button" onClick={handleRemoveImage} className="absolute top-2 right-2 p-1.5 rounded-lg bg-black/60 text-white hover:bg-black/80 transition-colors" title="Remove Images"><X className="w-4 h-4" /></button>
                </div>

                {existingImageUrls.length > 0 && (
                  <div className="flex flex-wrap gap-2 justify-center">
                    {existingImageUrls.map((url, index) => (
                      <div key={`${url}-${index}`} className="relative w-16 h-16 rounded-lg overflow-hidden border border-border bg-muted">
                        <img src={url} alt={`Product image ${index + 1}`} className="w-full h-full object-cover" />
                        <span className="absolute bottom-0 left-0 right-0 bg-black/60 text-white text-[9px] text-center font-semibold">{index + 1}</span>
                      </div>
                    ))}
                  </div>
                )}

                {imageFiles.length > 0 && (
                  <div className="flex flex-wrap gap-2 justify-center">
                    {imageFiles.map((file, index) => (
                      <div key={`${file.name}-${index}`} className="relative w-16 h-16 rounded-lg overflow-hidden border border-border bg-muted">
                        <img src={URL.createObjectURL(file)} alt={`Product image ${index + 1}`} className="w-full h-full object-cover" />
                        <button type="button" onClick={() => handleRemoveSelectedImage(index)} className="absolute top-1 right-1 w-5 h-5 rounded-full bg-black/70 text-white flex items-center justify-center" aria-label={`Remove image ${index + 1}`}><X className="w-3 h-3" /></button>
                        <span className="absolute bottom-0 left-0 right-0 bg-black/60 text-white text-[9px] text-center font-semibold">{index + 1}</span>
                      </div>
                    ))}
                  </div>
                )}
                <p className="text-[10px] text-muted-foreground text-center">{existingImageUrls.length > 1 ? `${existingImageUrls.length} images saved` : imageFiles.length > 1 ? `${imageFiles.length} images selected` : "1 image"}. Maximum 5 images.</p>
                <button type="button" onClick={() => fileInputRef.current?.click()} className="w-full h-9 rounded-lg border border-border text-xs font-medium text-muted-foreground hover:text-foreground hover:bg-muted transition-colors">Add / Replace Images</button>
              </div>
            ) : (
              <div onDragEnter={handleDrag} onDragOver={handleDrag} onDragLeave={handleDrag} onDrop={handleDrop} onClick={() => fileInputRef.current?.click()} className={`border-2 border-dashed rounded-xl p-6 text-center cursor-pointer transition-colors flex flex-col items-center justify-center gap-2 ${isDragActive ? "border-[#10B981] bg-[#10B981]/5" : "border-border hover:border-[#10B981]"}`}>
                {isUploading ? <Loader2 className="w-6 h-6 animate-spin text-[#10B981]" /> : <><Upload className="w-6 h-6 text-muted-foreground" /><div><p className="text-xs font-medium text-foreground">Click to upload up to 5 images</p><p className="text-[10px] text-muted-foreground mt-0.5">JPG, JPEG, PNG, WEBP • Max 5MB each</p></div></>}
              </div>
            )}

            <div className="border-t border-border pt-3 space-y-2">
              <label className="block text-[10px] font-semibold uppercase tracking-wider text-emerald-700">Choose from Rivo shared catalogue</label>
              <div className="flex gap-2">
                <input type="search" value={catalogueSearchQuery} onChange={e => setCatalogueSearchQuery(e.target.value)} onKeyDown={e => { if (e.key === "Enter") { e.preventDefault(); void searchSharedCatalogueImages(); } }} placeholder={form.name || "Search product name, brand or RC code"} className="min-w-0 flex-1 h-9 px-3 text-xs border border-border rounded-lg bg-background focus:outline-none focus:border-[#10B981]" />
                <button type="button" onClick={() => void searchSharedCatalogueImages()} disabled={isSearchingCatalogue} className="h-9 px-3 rounded-lg bg-[#10B981] hover:bg-[#059669] text-white text-xs font-semibold flex items-center gap-1.5 disabled:opacity-50">{isSearchingCatalogue ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Search className="w-3.5 h-3.5" />} Search</button>
              </div>
              <p className="text-[10px] text-muted-foreground">Searches Rivo's existing image-bearing master products. Selecting one links your listing to that shared product and uses its image as the default. Your own uploaded images remain separate.</p>
              {selectedCatalogueProduct && <div className="flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 p-2 text-xs text-emerald-800"><img src={selectedCatalogueProduct.image_url} alt="" className="h-10 w-10 rounded object-contain bg-white" /><span className="min-w-0 flex-1">Selected: <strong>{selectedCatalogueProduct.name}</strong></span><button type="button" onClick={() => { setSelectedCatalogueProduct(null); setImageUrl(""); setSelectedImageSource(null); }} className="rounded px-2 py-1 hover:bg-emerald-100">Remove</button></div>}
              {catalogueImageResults.length > 0 && <div className="grid grid-cols-2 gap-2 max-h-64 overflow-y-auto">{catalogueImageResults.map(result => <button type="button" key={result.id} onClick={() => selectSharedCatalogueImage(result)} className={`rounded-lg border p-2 text-left hover:border-emerald-400 ${selectedCatalogueProduct?.id === result.id ? "border-emerald-500 bg-emerald-50" : "border-border"}`}><img src={result.image_url} alt={result.name} loading="lazy" className="h-24 w-full rounded bg-white object-contain" /><span className="mt-1 block text-xs font-semibold line-clamp-2">{result.name}</span><span className="block text-[10px] text-muted-foreground">{result.brand || "Unbranded"} · {result.source_catalogue_id || "Rivo catalogue"}</span></button>)}</div>}
            </div>

            <div className="border-t border-border pt-3 space-y-2">
              <label className="block text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">Find a packaged product image</label>
              <div className="flex gap-2">
                <input
                  type="search"
                  value={imageSearchQuery}
                  onChange={(e) => setImageSearchQuery(e.target.value)}
                  onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); void searchProductImages(); } }}
                  placeholder={form.name || "Search product name or brand"}
                  className="min-w-0 flex-1 h-9 px-3 text-xs border border-border rounded-lg bg-background focus:outline-none focus:border-[#10B981]"
                  aria-label="Search product image catalog"
                />
                <button type="button" onClick={() => void searchProductImages()} disabled={isSearchingImages} className="h-9 px-3 rounded-lg bg-[#10B981] hover:bg-[#059669] text-white text-xs font-semibold flex items-center gap-1.5 disabled:opacity-50">
                  {isSearchingImages ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Search className="w-3.5 h-3.5" />}
                  Search
                </button>
              </div>
              <p className="text-[10px] leading-relaxed text-muted-foreground">Searches product catalogs, Wikimedia Commons, and Openverse for broader categories. Catalog coverage varies; check the exact product and usage rights before saving an image.</p>
              <div className="flex gap-2">
                <button type="button" onClick={() => window.open(`https://www.google.com/search?tbm=isch&q=${encodeURIComponent(imageSearchQuery || form.name)}`, "_blank", "noopener,noreferrer")} className="h-8 px-3 rounded-lg border border-border text-[10px] font-semibold flex items-center gap-1.5 hover:bg-muted">
                  Google Images <ExternalLink className="w-3 h-3" />
                </button>
              </div>
              <div className="flex gap-2">
                <input type="url" value={manualImageUrl} onChange={(e) => setManualImageUrl(e.target.value)} placeholder="Paste direct image URL (https://…)" className="min-w-0 flex-1 h-8 px-2 text-[10px] border border-border rounded-lg bg-background" aria-label="Direct product image URL" />
                <button type="button" onClick={() => {
                  const url = manualImageUrl.trim();
                  if (!/^https?:\/\//i.test(url)) {
                    setImageSearchMessage("Paste a valid direct image URL beginning with https:// or http://.");
                    return;
                  }
                  setImageFiles([]);
                  setImageFile(null);
                  setExistingImageUrls([]);
                  setImageUrl(url);
                  setIsImageError(false);
                  setImageSearchMessage("Image URL selected. Check the preview, then save the product.");
                }} className="h-8 px-3 rounded-lg bg-slate-800 text-white text-[10px] font-semibold">Use URL</button>
              </div>
              {imageSearchMessage && <p role="status" className="text-[10px] leading-relaxed text-muted-foreground">{imageSearchMessage}</p>}
              {imageSearchResults.length > 0 && (
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 pt-1">
                  {imageSearchResults.map((result, index) => (
                    <div key={`${result.source || "catalog"}-${result.barcode}-${result.image}-${index}`} className={`rounded-lg border p-2 transition-colors ${imageUrl === result.image ? "border-[#10B981] bg-[#10B981]/5" : "border-border"}`}>
                      <button type="button" onClick={() => selectCatalogImage(result)} className="w-full text-left">
                        <img src={result.image} alt={result.name} loading="lazy" className="w-full h-24 rounded-md object-contain bg-white" onError={(e) => { e.currentTarget.style.visibility = "hidden"; }} />
                        <span className="mt-1 block text-[10px] font-semibold leading-snug text-foreground line-clamp-2">{result.name}</span>
                        {result.brand && <span className="mt-0.5 block text-[9px] text-muted-foreground line-clamp-1">{result.brand}</span>}
                        {result.source && <span className="mt-1 block text-[9px] text-muted-foreground line-clamp-1">{result.source}</span>}
                        {result.license && <span className="mt-0.5 block text-[8px] text-muted-foreground line-clamp-2">{result.license}</span>}
                        <span className="mt-2 flex items-center gap-1 text-[9px] font-semibold text-[#059669]">Use image</span>
                      </button>
                      {result.sourceUrl && <a href={result.sourceUrl} target="_blank" rel="noreferrer" className="mt-1 inline-flex items-center gap-1 text-[9px] text-muted-foreground underline">Source <ExternalLink className="w-2.5 h-2.5" /></a>}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          <div className="bg-card border border-border rounded-xl p-4 shadow-sm space-y-4">
            <h3 className="font-semibold text-sm text-foreground flex items-center gap-1.5"><Sparkles className="w-4 h-4 text-[#10B981]" />Margin Insights</h3>
            <div className="space-y-3">
              <div className="flex items-center justify-between text-xs"><span className="text-muted-foreground">Selling Price</span><span className="font-semibold text-foreground">₹{sellPriceNum.toFixed(2)}</span></div>
              <div className="flex items-center justify-between text-xs"><span className="text-muted-foreground">Cost Price</span><span className="font-semibold text-foreground">₹{costPriceNum.toFixed(2)}</span></div>
              <div className="flex items-center justify-between text-xs"><span className="text-muted-foreground">GST</span><span className="font-semibold text-foreground">{gstPercent}%</span></div>
              <div className="border-t border-border pt-3"><div className="flex items-center justify-between"><span className="text-xs font-semibold text-muted-foreground">Estimated Net Profit</span><span className={`text-sm font-bold ${netProfit >= 0 ? "text-[#059669]" : "text-[#DC2626]"}`}>₹{netProfit.toFixed(2)}</span></div><div className="flex items-center justify-between mt-1"><span className="text-xs text-muted-foreground">Profit Margin</span><span className={`text-xs font-semibold ${profitPercentage >= 0 ? "text-[#059669]" : "text-[#DC2626]"}`}>{profitPercentage.toFixed(1)}%</span></div></div>
              <div className="flex items-center gap-2 text-[10px] text-muted-foreground bg-muted/40 rounded-lg p-2"><Percent className="w-3.5 h-3.5 shrink-0" /><span>Profit is calculated after removing GST from the selling price.</span></div>
            </div>
          </div>

          <div className="bg-card border border-border rounded-xl p-4 shadow-sm">
            <p className="text-xs text-muted-foreground mb-3">Changes are saved to your store when you select Update Product above.</p>
            <button type="button" onClick={() => onNavigate("products")} disabled={isSubmitting} className="w-full h-9 rounded-lg border border-border bg-background text-sm font-medium text-muted-foreground hover:text-foreground hover:bg-muted transition-colors disabled:opacity-50">Cancel</button>
          </div>
        </div>
      </form>
    </div>
  );
}
