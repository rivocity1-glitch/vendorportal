import { supabase } from '../lib/supabase';
import { ReviewItem } from '../smart-imports/types';

/**
 * Imports vendor inventory through the same universal-catalogue resolver used
 * by the Smart Import page. This legacy service must never write directly to
 * public.products because that would bypass catalogue identity and linking.
 */
export async function importReviewedProducts(items: ReviewItem[]): Promise<void> {
  const selectedItems = items.filter(item => item.selected);
  if (selectedItems.length === 0) return;

  const { data: authData, error: authError } = await supabase.auth.getUser();
  if (authError || !authData?.user) {
    throw new Error(`Authentication context invalid: ${authError?.message || 'No active vendor session found.'}`);
  }

  const { data: vendor, error: vendorError } = await supabase
    .from('vendors')
    .select('id')
    .eq('auth_user_id', authData.user.id)
    .single();

  if (vendorError || !vendor) {
    throw new Error(`Vendor profile verification failed: ${vendorError?.message || 'No merchant profile matches this account.'}`);
  }

  const payloads = selectedItems.map(item => {
    const sourceName = (item.sourceName || item.name || '').trim();
    const name = (item.catalogProductName || item.name || '').trim();
    const barcode = item.barcode?.trim() || null;
    const brand = item.brand?.trim() || null;
    const packSize = item.packSize?.trim() || item.weight?.trim() || null;

    if (!sourceName) throw new Error('Every selected product must have a product name.');
    if (!item.catalogProductId && !barcode && (!brand || !packSize)) {
      throw new Error(`Cannot import "${sourceName}": provide a barcode or both brand and pack size so Rivo can create a reliable catalogue identity.`);
    }

    const suppliedCategory = item.categoryId || item.category || null;
    const categoryId = suppliedCategory && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(suppliedCategory)
      ? suppliedCategory
      : null;

    return {
      name,
      sourceName,
      createCatalogueProduct: !item.catalogProductId,
      catalogProductId: item.catalogProductId || null,
      brand,
      description: item.description?.trim() || null,
      categoryId,
      sellingPrice: item.sellingPrice != null && Number(item.sellingPrice) > 0
        ? Number(item.sellingPrice)
        : item.mrp != null ? Number(item.mrp) : item.costPrice != null ? Number(item.costPrice) : null,
      costPrice: item.costPrice != null ? Number(item.costPrice) : null,
      purchaseRate: item.purchaseRate != null ? Number(item.purchaseRate) : null,
      mrp: item.mrp != null ? Number(item.mrp) : null,
      stock: item.stock != null ? Number(item.stock) : item.quantity != null ? Number(item.quantity) : 0,
      imageUrl: null,
      sourceImageUrl: null,
      barcode,
      sku: item.sku?.trim() || null,
      manufacturer: item.manufacturer?.trim() || null,
      weight: item.weight?.trim() || null,
      unit: item.unit?.trim() || null,
      productVariant: item.variant?.trim() || null,
      packagingType: item.packagingType?.trim() || null,
      packSize,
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
    };
  });

  const batchSize = 5;
  for (let offset = 0; offset < payloads.length; offset += batchSize) {
    const batch = payloads.slice(offset, offset + batchSize);
    const { data, error } = await supabase.rpc('import_vendor_products_batch_with_family', {
      p_products: batch
    });
    if (error) throw new Error(`Catalogue import failed: ${error.message}`);

    const result = Array.isArray(data) ? data[0] : data;
    if (!result) throw new Error('The database returned an empty catalogue import result.');
    if (Number(result.failed || 0) > 0) {
      const details = Array.isArray(result.errors)
        ? result.errors.map((entry: any) => entry.error || entry.name || 'Unknown row error').join('; ')
        : 'One or more product rows failed.';
      throw new Error(`Some products could not be imported: ${details}`);
    }
  }
}
