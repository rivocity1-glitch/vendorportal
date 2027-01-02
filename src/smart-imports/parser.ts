import { ParsedProduct } from './types';
import { normalizeFields } from './fieldNormalizer';

/** Normalizes common OCR artifacts in numerical or date strings. */
function fixOcrMistakes(text: string): string {
  return text
    .replace(/(?<=\\d)[O|o](?=\\d)/g, '0')
    .replace(/(?<=\\d)[I|l](?=\\d)/g, '1')
    .replace(/(?<=\\d)[S|s](?=\\d)/g, '5')
    .replace(/(?<=\\d)[B](?=\\d)/g, '8');
}

/** Cleans leading row index numbers or bullet prefixes from product names. */
function stripLeadingRowIndex(name: string): string {
  if (!name) return '';
  return name.replace(/^\\d+[\\.\\)\\s\\-]+(?=[A-Za-z])/, '').trim();
}

/** Extract sellable pack size from supplier descriptions without changing the source name. */
function extractPackSize(name: string): { packSize: string | null; weight: string | null } {
  if (!name) return { packSize: null, weight: null };
  // Prefer an explicit number + unit token; avoid treating MRP, HSN, GST or invoice
  // quantities as pack sizes by requiring a recognised physical/package unit.
  const match = name.match(/\b(\d+(?:\.\d+)?)\s*(kg|kgs|kilograms?|gm|gms?|grams?|mg|milligrams?|ltr|litres?|liters?|ml|millilitres?|milliliters?|pcs?|pieces?|tabs?|tablets?|capsules?|sachets?|packs?)\b/i);
  if (!match) return { packSize: null, weight: null };
  const amount = Number(match[1]);
  if (!Number.isFinite(amount) || amount <= 0) return { packSize: null, weight: null };
  const rawUnit = match[2].toLowerCase();
  const unit = /^(kg|kgs|kilogram|kilograms)$/.test(rawUnit) ? 'kg'
    : /^(gm|g|gram|grams)$/.test(rawUnit) ? 'g'
    : /^(mg|milligram|milligrams)$/.test(rawUnit) ? 'mg'
    : /^(ltr|litre|litres|liter|liters)$/.test(rawUnit) ? 'L'
    : /^(pc|pcs|piece|pieces)$/.test(rawUnit) ? 'pcs'
    : /^(tab|tabs|tablet|tablets)$/.test(rawUnit) ? 'tablets'
    : /^(capsule|capsules)$/.test(rawUnit) ? 'capsules'
    : /^(sachet|sachets)$/.test(rawUnit) ? 'sachets'
    : /^(pack|packs)$/.test(rawUnit) ? 'packs' : 'ml';
  const normalizedAmount = Number.isInteger(amount) ? String(amount) : String(amount);
  const packSize = `${normalizedAmount} ${unit}`;
  return { packSize, weight: packSize };
}

/**
 * Reject text fragments that cannot be a product description.
 * Supplier PDFs often expose currency labels, totals and amount-only rows as
 * separate text lines. These must never enter the product matching pipeline.
 */
function isNonProductLine(value: string): boolean {
  const text = value.trim().replace(/[()\\[\\]]/g, '').replace(/\\s+/g, ' ');
  if (!text) return true;

  // Currency markers with or without punctuation/parentheses.
  if (/^(?:rs\\.?|inr|₹)$/i.test(text)) return true;

  // Amount-only rows, including Indian digit grouping (1,77,000.00).
  if (/^(?:rs\\.?\\s*|inr\\s*|₹\\s*)?-?\\d[\\d,]*(?:\\.\\d{1,2})?\\s*(?:only)?$/i.test(text)) return true;

  // Invoice totals and summary labels, including OCR variants like "Total 200".
  if (/^(?:(?:sub\\s*)?total|grand\\s*total|net\\s*(?:total|amount)|amount\\s*payable|balance\\s*due)(?:\\s|[:#-]|$)/i.test(text)) return true;

  // Require at least one alphabetic character; numbers and symbols alone are not products.
  if (!/[A-Za-z]/.test(text)) return true;

  return false;
}

/**
 * Parses pipe-delimited or unformatted invoice rows into ParsedProduct objects.
 * Unformatted fallback rows are conservatively filtered to prevent PDF metadata
 * and financial summary fragments from being treated as product names.
 */
export function parseInvoiceLines(lines: string[]): ParsedProduct[] {
  const parsedProducts: ParsedProduct[] = [];

  const skipKeywords = [
    'INVOICE NO', 'BILL NO', 'INVOICE NUMBER', 'BILL NUMBER',
    'GST SUMMARY', 'TAX SUMMARY', 'CGST', 'SGST', 'IGST', 'CESS',
    'GRAND TOTAL', 'NET TOTAL', 'SUB TOTAL', 'TOTAL AMOUNT', 'ROUND OFF',
    'DISCOUNT', 'ADDRESS', 'PHONE', 'MOBILE', 'TEL', 'EMAIL',
    'BANK DETAILS', 'ACCOUNT NO', 'IFSC', 'UPI', 'QR CODE',
    'TERMS & CONDITIONS', 'TERMS AND CONDITIONS', 'SIGNATURE',
    'AUTHORIZED SIGNATORY', 'THANK YOU', 'VISIT AGAIN', 'PAGE '
  ];

  const headerLabels = [
    'product', 'product name', 'item', 'description', 'name', 'productname', 'particulars'
  ];

  for (let idx = 0; idx < lines.length; idx++) {
    try {
      const originalLine = lines[idx];
      const trimmedLine = originalLine.trim();
      if (!trimmedLine) continue;

      const upperLine = trimmedLine.toUpperCase();
      if (skipKeywords.some(keyword => upperLine.includes(keyword))) continue;

      const correctedLine = fixOcrMistakes(trimmedLine);

      if (correctedLine.includes('|')) {
        const columns = correctedLine.split('|').map(col => col.trim());
        if (columns.length === 0) continue;

        const normalized = normalizeFields(columns);
        let rawProductName = stripLeadingRowIndex(normalized.productName || columns[0] || '');

        if (headerLabels.includes(rawProductName.toLowerCase()) || isNonProductLine(rawProductName)) {
          continue;
        }

        const quantity = normalized.quantity !== null && normalized.quantity !== undefined && String(normalized.quantity).trim() !== ''
          ? parseFloat(String(normalized.quantity)) : null;
        const costPrice = normalized.purchasePrice !== null && normalized.purchasePrice !== undefined && String(normalized.purchasePrice).trim() !== ''
          ? parseFloat(String(normalized.purchasePrice)) : null;
        const sellingPrice = normalized.sellingPrice !== null && normalized.sellingPrice !== undefined && String(normalized.sellingPrice).trim() !== ''
          ? parseFloat(String(normalized.sellingPrice)) : null;
        const mrp = normalized.mrp !== null && normalized.mrp !== undefined && String(normalized.mrp).trim() !== ''
          ? parseFloat(String(normalized.mrp)) : null;
        const gstPercent = normalized.gst !== null && normalized.gst !== undefined && String(normalized.gst).trim() !== ''
          ? parseFloat(String(normalized.gst).replace(/%/g, '').trim()) : null;
        const invoiceAmount = normalized.amount !== null && normalized.amount !== undefined && String(normalized.amount).trim() !== ''
          ? parseFloat(String(normalized.amount).replace(/,/g, '').trim()) : null;

        const extractedPackSize = extractPackSize(rawProductName);
        const parsedProduct: ParsedProduct = {
          name: rawProductName,
          packSize: extractedPackSize.packSize,
          weight: extractedPackSize.weight,
          quantity: isNaN(quantity as number) ? null : quantity,
          mrp: isNaN(mrp as number) ? null : mrp,
          costPrice: isNaN(costPrice as number) ? null : costPrice,
          sellingPrice: isNaN(sellingPrice as number) ? null : sellingPrice,
          invoiceAmount: isNaN(invoiceAmount as number) ? null : invoiceAmount,
          expiry: normalized.expiry || null,
          batch: normalized.batch || null,
          rawText: originalLine,
          barcode: normalized.barcode || null,
          sku: normalized.sku || null,
          gstRate: isNaN(gstPercent as number) ? null : gstPercent,
          gstSlab: gstPercent !== null && !isNaN(gstPercent) ? `${gstPercent}%` : null,
          gstPercent: isNaN(gstPercent as number) ? null : gstPercent,
          hsnCode: normalized.hsn || null,
          unit: normalized.unit || null,
          confidence: 100,
          manufacturingDate: normalized.manufacturingDate || null,
          mfgDate: normalized.manufacturingDate || null,
          manufacturer: normalized.manufacturer || null,
          brand: normalized.brand || null,
          ptr: normalized.ptr != null ? parseFloat(String(normalized.ptr)) : null,
          pts: normalized.pts != null ? parseFloat(String(normalized.pts)) : null,
          netRate: normalized.netRate != null ? parseFloat(String(normalized.netRate)) : null,
          cgst: normalized.cgst != null ? parseFloat(String(normalized.cgst)) : null,
          sgst: normalized.sgst != null ? parseFloat(String(normalized.sgst)) : null,
          igst: normalized.igst != null ? parseFloat(String(normalized.igst)) : null
        };

        parsedProducts.push(parsedProduct);
        continue;
      }

      // Fallback unformatted string parser: only accept plausible product text.
      const cleanedName = stripLeadingRowIndex(correctedLine);
      if (headerLabels.includes(cleanedName.toLowerCase()) || isNonProductLine(cleanedName)) continue;

      const extractedPackSize = extractPackSize(cleanedName);
      parsedProducts.push({
        name: cleanedName,
        packSize: extractedPackSize.packSize,
        weight: extractedPackSize.weight,
        quantity: null,
        mrp: null,
        costPrice: null,
        expiry: null,
        batch: null,
        manufacturer: null,
        rawText: originalLine,
        barcode: null,
        sku: null,
        gstRate: null,
        gstSlab: null,
        gstPercent: null,
        hsnCode: null,
        unit: null,
        confidence: 100,
        manufacturingDate: null,
        mfgDate: null
      });
    } catch (error) {
      console.error('Error parsing line:', error);
    }
  }

  return parsedProducts;
}
