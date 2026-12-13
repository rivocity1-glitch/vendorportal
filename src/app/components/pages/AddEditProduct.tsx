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
} from "lucide-react";
import { supabase } from "../../../lib/supabase";

interface StoreCategory {
  id: string;
  name: string;
  status?: string;
  display_order?: number;
  requires_drug_license?: boolean;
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
  const [categories, setCategories] = useState<StoreCategory[]>([]);
  const [masterResults, setMasterResults] = useState<any[]>([]);
  const [selectedMaster, setSelectedMaster] = useState<any | null>(null);
  const [masterSearching, setMasterSearching] = useState(false);
  const [productVariant, setProductVariant] = useState("");
  const [packagingType, setPackagingType] = useState("");
  const [autoMasterMatch, setAutoMasterMatch] = useState<any | null>(null);
  const [autoMasterStatus, setAutoMasterStatus] = useState<"idle" | "searching" | "exact" | "review" | "unmatched">("idle");



  useEffect(() => {
    let cancelled = false;
    const loadLinkedMaster = async () => {
      const masterId = product?.universal_product_id;
      if (!masterId) {
        setSelectedMaster(null);
        return;
      }
      const { data, error } = await supabase
        .from("universal_products")
        .select("id,name,brand,manufacturer,barcode,weight,unit,pack_size,product_variant,packaging_type,image_url")
        .eq("id", masterId)
        .maybeSingle();
      if (!cancelled && !error && data) {
        setSelectedMaster(data);
      }
    };
    void loadLinkedMaster();
    return () => { cancelled = true; };
  }, [product?.id, product?.universal_product_id]);




  const [form, setForm] = useState({
    name: "",
    brand: "",
    category_id: "",
    price: "",
    cost_price: "",
    ptr: "",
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

  // The product-name field is also the single master-catalogue search field.
  // Selecting a result fills the same product identity fields; no second search box is shown.
  useEffect(() => {
    let cancelled = false;
    const searchMaster = async () => {
      const query = form.name.trim();
      if (query.length < 2 || (selectedMaster && selectedMaster.name?.toLowerCase() === query.toLowerCase())) {
        setMasterResults([]);
        setMasterSearching(false);
        return;
      }
      setMasterSearching(true);
      try {
        const { data, error } = await supabase.rpc("search_vendor_master_catalogue", {
          p_query: query,
          p_limit: 12
        });
        if (error) throw error;
        if (!cancelled) setMasterResults(data || []);
      } catch (err) {
        console.error("Master catalogue search failed:", err);
        if (!cancelled) setMasterResults([]);
      } finally {
        if (!cancelled) setMasterSearching(false);
      }
    };
    const timer = window.setTimeout(() => { void searchMaster(); }, 250);
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, [form.name, selectedMaster?.id]);


  useEffect(() => {
    let cancelled = false;
    const name = form.name.trim();
    const brand = form.brand.trim();
    const packSize = form.weightValue.trim() ? `${form.weightValue.trim()} ${form.weightUnit}` : "";
    if (name.length < 3 || !brand || !packSize) {
      setAutoMasterMatch(null);
      setAutoMasterStatus("idle");
      return;
    }
    const timer = window.setTimeout(async () => {
      setAutoMasterStatus("searching");
      const { data, error } = await supabase.functions.invoke("match-vendor-master-product", {
        body: {
          name, brand, pack_size: packSize, unit: form.weightUnit,
          product_variant: productVariant.trim(),
          packaging_type: packagingType.trim(), barcode: form.barcode.trim()
        }
      });
      if (cancelled) return;
      if (error || !data) {
        setAutoMasterMatch(null);
        setAutoMasterStatus("unmatched");
        return;
      }
      setAutoMasterMatch(data);
      setAutoMasterStatus(data.status || "unmatched");
      if (data.status === "exact" && data.match?.id) {
        const master = data.match;
        setSelectedMaster(master);
        const pack = String(master.pack_size || master.weight || "").trim();
        const packMatch = pack.match(/^([0-9]+(?:\.[0-9]+)?)\s*(kg|g|gm|ml|ltr|l|pcs|bottle|pack|unit|set|dozen)?$/i);
        const aliases: Record<string, string> = { g: "Gm", gm: "Gm", kg: "Kg", ml: "Ml", l: "Ltr", ltr: "Ltr", pcs: "Pcs", bottle: "Bottle", pack: "Pack", unit: "Unit", set: "Set", dozen: "Dozen" };
        const masterUnit = String(master.unit || "").trim().toLowerCase();
        const normalizedMasterUnit = aliases[masterUnit] || "";
        setForm(current => ({
          ...current,
          name: master.name || current.name,
          brand: master.brand || current.brand,
          barcode: master.barcode || current.barcode,
          category_id: master.category_id || current.category_id,
          description: master.description || current.description,
          ...(packMatch ? {
            weightValue: packMatch[1],
            weightUnit: aliases[(packMatch[2] || "").toLowerCase()] || normalizedMasterUnit || current.weightUnit
          } : normalizedMasterUnit ? { weightUnit: normalizedMasterUnit } : {})
        }));
        setProductVariant(master.product_variant || "");
        setPackagingType(master.packaging_type || "");
      }
    }, 450);
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, [form.name, form.brand, form.weightValue, form.weightUnit, form.barcode, productVariant, packagingType]);

  // Hydrate the form whenever the selected product changes, including Previous/Next navigation.
  useEffect(() => {
    let cancelled = false;
    const hydrateProduct = async () => {
      if (!product?.id) {
        setForm({ name: "", brand: "", category_id: "", price: "", cost_price: "", ptr: "", mrp: "", gst_slab: "5", batch_number: "", expiry_date: "", weightValue: "", weightUnit: "Pcs", description: "", stock: "", sku: "", barcode: "", is_exclusive: false, allow_loose_quantity: false, loose_min_quantity: "100", loose_max_quantity: "5000", loose_step_quantity: "100", loose_unit: "Pcs" });
        setImageUrl("");
        setImageFiles([]);
        setImageFile(null);
        setExistingImageUrls([]);
        setProductVariant("");
        setPackagingType("");
        return;
      }

      const rawWeight = String(product.weight || "").trim();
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
        try {
          const parsed = JSON.parse(rawImages);
          imageUrls = Array.isArray(parsed)
            ? parsed.filter((value): value is string => typeof value === "string" && /^https?:\/\//i.test(value))
            : [];
        } catch {
          if (/^https?:\/\//i.test(rawImages.trim())) imageUrls = [rawImages.trim()];
        }
      } else if (Array.isArray(rawImages)) {
        imageUrls = rawImages.filter((value): value is string => typeof value === "string" && /^https?:\/\//i.test(value));
      }

      // Only products.image_url values owned by this vendor are loaded here.
      // Admin's one-time legacy cleanup removes old copied master-image URLs.
      if (cancelled) return;

      setForm({
        name: String(product.name || ""), brand: String(product.brand || ""), category_id: String(product.category_id || ""),
        price: product.selling_rate == null ? (product.price == null ? "" : String(product.price)) : String(product.selling_rate), cost_price: product.cost_price == null ? "" : String(product.cost_price), ptr: product.ptr == null ? "" : String(product.ptr), mrp: product.mrp == null ? "" : String(product.mrp),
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
      setExistingImageUrls(imageUrls);
      setProductVariant(String(product.product_variant || ""));
      setPackagingType(String(product.packaging_type || ""));
      setImageUrl(imageUrls[0] || "");
      setImageFiles([]);
      setImageFile(null);
      setIsImageError(false);
    };
    void hydrateProduct();
    return () => { cancelled = true; };
  }, [product?.id]);
  useEffect(() => {
    let cancelled = false;
    const fetchCategories = async () => {
      try {
        const { data, error } = await supabase
          .from("product_categories")
          .select("id, name, status, display_order, requires_drug_license")
          .eq("status", "active")
          .not("parent_id", "is", null)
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

  const handleField = (key: string, value: string) => {
    setForm(current => ({ ...current, [key]: value }));
    if (["name", "brand", "barcode", "weightValue", "weightUnit"].includes(key)) {
      setSelectedMaster(null);
    }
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
   
    setIsImageError(false);
    if (fileInputRef.current) fileInputRef.current.value = "";
  };

  // Link the vendor listing to the shared master catalogue. Product identity
  // is shared; vendor images remain private overrides on the vendor listing.
  const resolveUniversalProduct = async (productId: string): Promise<void> => {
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

    if (selectedCategory.requires_drug_license && (!form.batch_number.trim() || !form.expiry_date.trim())) {
      alert("Batch Number and Expiry Date are required for this regulated product category.");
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
        pack_size: finalWeightString,
        product_variant: productVariant.trim() || null,
        packaging_type: packagingType.trim() || null,
        brand: form.brand.trim() || null,
        category_id: selectedCategory.id,
        price: parseFloat(form.price),
        selling_rate: parseFloat(form.price),
        cost_price: parseFloat(form.cost_price),
        ptr: form.ptr.trim() === "" ? null : parseFloat(form.ptr),
        mrp: parseFloat(form.mrp),
        gst_slab: `${numericGst}%`,
        gst_rate: numericGst,
        batch_number: form.batch_number || null,
        expiry_date: form.expiry_date || null,
        weight: finalWeightString,
        unit: form.weightUnit || null,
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
            alert("A product with this exact SKU identity, barcode, or vendor SKU already exists.");
            setIsSubmitting(false);
            return;
          }
          throw error;
        }
        savedProductId = editingId;

        if (selectedMaster?.id && selectedMaster.id !== product?.universal_product_id) {
          const { data: linkedVariantId, error: linkError } = await supabase.rpc("link_vendor_product_to_master", {
            p_product_id: savedProductId,
            p_universal_product_id: selectedMaster.id
          });
          if (linkError) throw new Error(`Product saved, but shared catalogue variant linking failed: ${linkError.message}`);
          if (!linkedVariantId) throw new Error("Product saved, but no shared catalogue variant was linked.");
        }
      } else {
        if (!selectedMaster?.id && autoMasterStatus === "searching") {
          throw new Error("Wait for the catalogue identity check to finish before saving this product.");
        }
        if (!selectedMaster?.id && autoMasterStatus === "review") {
          throw new Error("Similar catalogue products were found. Select the exact SKU or complete its variant and packaging details before creating a new one.");
        }
        if (!selectedMaster?.id && (!form.brand.trim() || !finalWeightString)) {
          throw new Error("Enter the product brand and pack size/unit so Rivo can safely match it or create a new shared catalogue SKU.");
        }

        const importPayload = {
          name: form.name.trim(),
          sourceName: form.name.trim(),
          createCatalogueProduct: !selectedMaster?.id,
          catalogProductId: selectedMaster?.id || null,
          brand: form.brand.trim() || null,
          description: form.description.trim() || null,
          categoryId: selectedCategory.id,
          sellingPrice: parseFloat(form.price),
          costPrice: parseFloat(form.cost_price),
          purchaseRate: parseFloat(form.cost_price),
          mrp: parseFloat(form.mrp),
          stock: parseInt(form.stock) || 0,
          imageUrl: null,
          barcode: form.barcode.trim() || null,
          sku: form.sku.trim() || null,
          manufacturer: selectedMaster?.manufacturer || null,
          weight: finalWeightString,
          unit: form.weightUnit || null,
          productVariant: productVariant.trim() || null,
          packagingType: packagingType.trim() || null,
          packSize: finalWeightString,
          batch: form.batch_number || null,
          expiry: form.expiry_date || null,
          gstRate: numericGst,
          gstSlab: `${numericGst}%`,
          ptr: form.ptr.trim() === "" ? null : parseFloat(form.ptr),
          lowStockThreshold: 5
        };

        const { data, error } = await supabase.rpc("import_vendor_product", {
          p_product: importPayload
        });
        if (error) throw error;
        const importResult = Array.isArray(data) ? data[0] : data;
        if (!importResult?.product_id) {
          throw new Error("The catalogue import did not return a vendor listing ID.");
        }
        savedProductId = String(importResult.product_id);

        // The RPC creates or matches the shared catalogue SKU and links the
        // vendor listing. Save the remaining vendor-only settings afterwards.
        const vendorDetails = { ...productPayload };
        if (!finalImageUrl) delete (vendorDetails as any).image_url;
        const { error: detailsError } = await supabase
          .from("products")
          .update(vendorDetails)
          .eq("id", savedProductId);
        if (detailsError) {
          throw new Error(`The product was linked to the shared catalogue, but vendor details could not be saved: ${detailsError.message}`);
        }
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
              <input type="text" required autoComplete="off" placeholder="Search or enter product name…" value={form.name} onChange={e => { const value = e.target.value; handleField("name", value); if (selectedMaster && value.trim().toLowerCase() !== String(selectedMaster.name || "").toLowerCase()) setSelectedMaster(null); }} className="w-full h-10 px-3 text-sm border border-border rounded-lg bg-background focus:outline-none focus:border-[#10B981] focus:ring-2 focus:ring-[#10B981]/10" />
              {masterSearching && <p className="mt-1 text-[10px] text-muted-foreground">Searching Rivo catalogue…</p>}
              {masterResults.length > 0 && (
                <div className="mt-1 max-h-52 overflow-y-auto rounded-lg border border-border bg-card shadow-lg divide-y divide-border">
                  {masterResults.map(item => (
                    <button key={item.id} type="button" onClick={() => {
                      setSelectedMaster(item);
                      const pack = String(item.pack_size || item.weight || "").trim();
                      const packMatch = pack.match(/^([0-9]+(?:\.[0-9]+)?)\s*(kg|g|gm|ml|ltr|l|pcs|bottle|pack|unit|set|dozen)?$/i);
                      const aliases: Record<string, string> = { g: "Gm", gm: "Gm", kg: "Kg", ml: "Ml", l: "Ltr", ltr: "Ltr", pcs: "Pcs", bottle: "Bottle", pack: "Pack", unit: "Unit", set: "Set", dozen: "Dozen" };
                      const masterUnit = String(item.unit || "").trim().toLowerCase();
                      const normalizedMasterUnit = aliases[masterUnit] || "";
                      setForm(current => ({
                        ...current,
                        name: item.name || current.name,
                        brand: item.brand || current.brand,
                        barcode: item.barcode || current.barcode,
                        category_id: item.category_id || current.category_id,
                        description: item.description || current.description,
                        ...(packMatch ? {
                          weightValue: packMatch[1],
                          weightUnit: aliases[(packMatch[2] || "").toLowerCase()] || normalizedMasterUnit || current.weightUnit
                        } : normalizedMasterUnit ? { weightUnit: normalizedMasterUnit } : {})
                      }));
                      setProductVariant(item.product_variant || "");
                      setPackagingType(item.packaging_type || "");
                      setMasterResults([]);
                    }} className="w-full text-left p-2.5 hover:bg-muted/60">
                      <span className="flex items-center gap-2">
                        {item.image_url ? <img src={item.image_url} alt="" className="w-9 h-9 rounded border border-border bg-white object-contain shrink-0" /> : null}
                        <span className="min-w-0">
                          <span className="block text-xs font-medium text-foreground">{item.name}</span>
                          <span className="block text-[10px] text-muted-foreground">{[item.brand, item.weight || item.pack_size, item.unit, item.product_variant, item.packaging_type].filter(Boolean).join(" • ")}</span>
                          {item.matched_alias && <span className="block text-[10px] text-emerald-700">Matched alias: {item.matched_alias}</span>}
                        </span>
                      </span>
                    </button>
                  ))}
                </div>
              )}
              {selectedMaster && (
                <div className="mt-2 flex items-center gap-3 rounded-lg border border-emerald-200 bg-emerald-50/60 p-2">
                  {selectedMaster.image_url && <img src={selectedMaster.image_url} alt="" className="h-14 w-14 rounded bg-white object-contain" />}
                  <div className="min-w-0">
                    <p className="text-[10px] font-semibold text-emerald-800">Shared catalogue product selected</p>
                    <p className="text-xs text-foreground">{selectedMaster.name}</p>
                    <p className="text-[10px] text-muted-foreground">{[selectedMaster.brand, selectedMaster.weight || selectedMaster.pack_size, selectedMaster.unit].filter(Boolean).join(" • ")}</p>
                  </div>
                </div>
              )}
            </div>
            <div>
              <label className="block text-xs font-semibold text-muted-foreground mb-1 uppercase tracking-wider">Brand (optional)</label>
              <input type="text" placeholder="e.g., Tata, Amul, Everest" value={form.brand} onChange={e => handleField("brand", e.target.value)} className="w-full h-10 px-3 text-sm border border-border rounded-lg bg-background focus:outline-none focus:border-[#10B981]" />
            </div>
            <div>
              <label className="block text-xs font-semibold text-muted-foreground mb-1 uppercase tracking-wider">Product variant (optional)</label>
              <input type="text" placeholder="e.g. Toned, Full Cream, Mango, Zero Sugar, 128 GB" value={productVariant} onChange={e => { setProductVariant(e.target.value); setSelectedMaster(null); }} className="w-full h-10 px-3 text-sm border border-border rounded-lg bg-background focus:outline-none focus:border-[#10B981]" />
            </div>
            <div>
              <label className="block text-xs font-semibold text-muted-foreground mb-1 uppercase tracking-wider">Packaging type (optional)</label>
              <input type="text" placeholder="e.g. Pouch, Bottle, Jar, Box, Tube" value={packagingType} onChange={e => { setPackagingType(e.target.value); setSelectedMaster(null); }} className="w-full h-10 px-3 text-sm border border-border rounded-lg bg-background focus:outline-none focus:border-[#10B981]" />
            </div>
            {autoMasterStatus !== "idle" && (
              <div className="rounded-lg border border-emerald-200 bg-emerald-50/70 p-3 text-xs">
                {autoMasterStatus === "searching" ? "Checking Rivo master catalogue…" : autoMasterStatus === "exact" ? (
                  <div className="flex items-center gap-3">
                    {autoMasterMatch?.match?.image_url ? <img src={autoMasterMatch.match.image_url} alt="" className="w-14 h-14 object-contain rounded bg-white" /> : null}
                    <div><p className="font-semibold text-emerald-800">Exact catalogue match found</p><p className="text-slate-700">{autoMasterMatch?.match?.name} · {autoMasterMatch?.match?.pack_size} · {[autoMasterMatch?.match?.product_variant, autoMasterMatch?.match?.packaging_type].filter(Boolean).join(" · ")}</p><p className="text-emerald-700">{autoMasterMatch?.match?.image_url ? "Shared catalogue image will be used." : "Matched, but no master image is available yet."}</p></div>
                  </div>
                ) : <p className="text-amber-800">{autoMasterMatch?.reason || "No exact master product match. Select a master product manually or continue without a match."}</p>}
              </div>
            )}
            <div>
              <label className="block text-xs font-semibold text-muted-foreground mb-1 uppercase tracking-wider">Category *</label>
              <select required value={form.category_id} onChange={e => handleField("category_id", e.target.value)} className="w-full h-10 px-3 text-sm border border-border rounded-lg bg-background focus:outline-none focus:border-[#10B981]">
                <option value="" disabled>{categories.length === 0 ? "Loading categories..." : "Select category"}</option>
                {categories.map(category => <option key={category.id} value={category.id}>{category.name}</option>)}
              </select>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div><label className="block text-xs font-semibold text-muted-foreground mb-1 uppercase tracking-wider">Purchase / Cost *</label><input type="number" step="0.01" min="0" required placeholder="0.00" value={form.cost_price} onChange={e => handleField("cost_price", e.target.value)} className="w-full h-10 px-3 text-sm border border-border rounded-lg bg-background focus:outline-none focus:border-[#10B981]" /></div>
              <div><label className="block text-xs font-semibold text-muted-foreground mb-1 uppercase tracking-wider">PTR</label><input type="number" step="0.01" min="0" placeholder="Optional" value={form.ptr} onChange={e => handleField("ptr", e.target.value)} className="w-full h-10 px-3 text-sm border border-border rounded-lg bg-background focus:outline-none focus:border-[#10B981]" /></div>
              <div><label className="block text-xs font-semibold text-muted-foreground mb-1 uppercase tracking-wider">Selling Rate *</label><input type="number" step="0.01" min="0" required placeholder="0.00" value={form.price} onChange={e => handleField("price", e.target.value)} className="w-full h-10 px-3 text-sm border border-border rounded-lg bg-background focus:outline-none focus:border-[#10B981]" /></div>
              <div><label className="block text-xs font-semibold text-muted-foreground mb-1 uppercase tracking-wider">MRP *</label><input type="number" step="0.01" min="0" required placeholder="0.00" value={form.mrp} onChange={e => handleField("mrp", e.target.value)} className="w-full h-10 px-3 text-sm border border-border rounded-lg bg-background focus:outline-none focus:border-[#10B981]" /></div>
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
            <h3 className="text-xs font-bold text-muted-foreground uppercase tracking-wider flex items-center gap-2"><Upload className="w-4 h-4 text-[#10B981]" />Optional Vendor Photo</h3>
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
                {isUploading ? <Loader2 className="w-6 h-6 animate-spin text-[#10B981]" /> : <><Upload className="w-6 h-6 text-muted-foreground" /><div><p className="text-xs font-medium text-foreground">Upload your own product photo (optional)</p><p className="text-[10px] text-muted-foreground mt-0.5">JPG, JPEG, PNG or WEBP • Up to 5 photos, max 5MB each</p></div></>}
              </div>
            )}

            <div className="border-t border-border pt-3">
              <p className="text-[10px] leading-relaxed text-muted-foreground">
                This photo is optional and is shown as this vendor's own product image. If you leave it empty,
                RivoCity uses the approved shared product image when one is available. Your photo is never
                added to the shared product catalogue.
              </p>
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
