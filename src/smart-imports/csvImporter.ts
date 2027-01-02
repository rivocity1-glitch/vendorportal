import Papa from 'papaparse';
import { ParsedProduct } from './types';
import * as fieldNormalizer from './fieldNormalizer';

function normalizeDate(value: unknown): string | null {
  if (value === null || value === undefined || String(value).trim() === '') return null;
  const input = String(value).trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(input)) return input;
  const dmy = input.match(/^(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{4})$/);
  if (dmy) {
    const [, day, month, year] = dmy;
    const d = Number(day), m = Number(month);
    if (d >= 1 && d <= 31 && m >= 1 && m <= 12) return `${year}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  }
  const parsed = Date.parse(input);
  if (Number.isFinite(parsed)) {
    const date = new Date(parsed);
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
  }
  return null;
}

function normalizeExpiryDate(value: unknown): string | null {
  if (value === null || value === undefined || String(value).trim() === '') return null;
  const input = String(value).trim();
  const yearMonth = input.match(/^(\d{4})[-/](\d{1,2})$/);
  if (yearMonth) {
    const year = Number(yearMonth[1]);
    const month = Number(yearMonth[2]);
    if (month >= 1 && month <= 12) {
      const lastDay = new Date(year, month, 0).getDate();
      return `${year}-${String(month).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`;
    }
  }
  const monthYear = input.match(/^(\d{1,2})[\/-](\d{2,4})$/);
  if (monthYear) {
    const month = Number(monthYear[1]);
    let year = Number(monthYear[2]);
    if (year < 100) year += year >= 70 ? 1900 : 2000;
    if (month >= 1 && month <= 12) {
      const lastDay = new Date(year, month, 0).getDate();
      return `${year}-${String(month).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`;
    }
  }
  const monthName = input.match(/^([A-Za-z]{3,9})[-/\s]+(\d{2,4})$/);
  if (monthName) {
    const parsedMonth = Date.parse(`1 ${monthName[1]} 2000`);
    let year = Number(monthName[2]);
    if (year < 100) year += year >= 70 ? 1900 : 2000;
    if (Number.isFinite(parsedMonth)) {
      const month = new Date(parsedMonth).getMonth() + 1;
      const lastDay = new Date(year, month, 0).getDate();
      return `${year}-${String(month).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`;
    }
  }
  return normalizeDate(input);
}
function parseNumber(value: unknown): number | null {
  if (value === null || value === undefined || String(value).trim() === '') return null;
  const cleaned = String(value).replace(/[,₹$€£%]/g, '').replace(/\s/g, '').trim();
  const match = cleaned.match(/^-?\d+(?:\.\d+)?/);
  if (!match) return null;
  const parsed = Number(match[0]);
  return Number.isFinite(parsed) ? parsed : null;
}

function parseBoolean(value: unknown): boolean | null {
  if (value === null || value === undefined || String(value).trim() === '') return null;
  const normalized = String(value).trim().toLowerCase();
  if (['true', 'yes', 'y', '1'].includes(normalized)) return true;
  if (['false', 'no', 'n', '0'].includes(normalized)) return false;
  return null;
}

function scoreHeaderRow(row: string[]): number {
  const headers = fieldNormalizer.normalizeHeaders(row);
  const hasName = headers.includes('productName');
  const isLegacyRivoLayout =
    headers.includes('subcategory') &&
    headers.includes('category') &&
    headers.includes('productCategory');
  const isRivoCatalogueLayout = headers.some(header =>
    ['brandId', 'catalogProductId', 'imageUrl', 'categoryId', 'verificationStatus'].includes(header)
  );
  const hasPriceOrQuantity = headers.some(header =>
    ['quantity', 'purchasePrice', 'sellingPrice', 'mrp', 'ptr', 'pts', 'netRate'].includes(header)
  );
  const recognized = headers.filter(header => header !== '').length;
  return (hasName || isLegacyRivoLayout) && (hasPriceOrQuantity || isRivoCatalogueLayout) ? 100 + recognized : 0;
}

export async function parseCsvFile(file: File): Promise<ParsedProduct[]> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();

    reader.onload = (event: ProgressEvent<FileReader>) => {
      try {
        const text = String(event.target?.result ?? '').replace(/^\uFEFF/, '');
        if (!text.trim()) throw new Error('The selected CSV file is empty.');

        // First parse without headers so we can locate a real header row even
        // when suppliers put a company name, invoice number or blank lines first.
        // Papa Parse auto-detects comma, semicolon, tab and other delimiters.
        const preliminary = Papa.parse<string[]>(text, {
          header: false,
          skipEmptyLines: 'greedy',
          // Let Papa Parse infer comma, semicolon, tab or pipe delimiters.
        });
        const rawRows = preliminary.data;
        let headerRowIndex = -1;
        let bestScore = 0;

        for (let index = 0; index < Math.min(rawRows.length, 25); index++) {
          const score = scoreHeaderRow(rawRows[index] || []);
          if (score > bestScore) {
            bestScore = score;
            headerRowIndex = index;
          }
        }

        if (headerRowIndex < 0) {
          throw new Error(
            'Could not identify the CSV header row. Include a product name column plus vendor quantity/price fields or Rivo catalogue identifiers.'
          );
        }

        // Re-serialise only after delimiter detection and header-row selection;
        // Papa.unparse safely quotes values containing commas or quotes.
        const headerWidth = rawRows[headerRowIndex]?.length ?? 0;
        if (headerWidth === 0) {
          throw new Error('The detected CSV header row is empty.');
        }

        const selectedRows = rawRows.slice(headerRowIndex).map((row, rowIndex) => {
          const extraValues = row.slice(headerWidth).filter(value =>
            value !== null && value !== undefined && String(value).trim() !== ''
          );
          if (extraValues.length > 0) {
            throw new Error(
              `CSV row ${headerRowIndex + rowIndex + 1} contains more columns than the header. Check the supplier file for an extra delimiter.`
            );
          }
          return Array.from({ length: headerWidth }, (_, columnIndex) => row[columnIndex] ?? '');
        });

        const csvFromHeader = Papa.unparse(selectedRows);
        const parsed = Papa.parse<Record<string, unknown>>(csvFromHeader, {
          header: true,
          skipEmptyLines: 'greedy',
          transformHeader: (header: string) =>
            fieldNormalizer.normalizeHeaders([header])[0] || header.trim()
        });

        if (parsed.errors.length > 0) {
          console.warn('CSV parse warnings:', parsed.errors);
        }

        const headers = Object.keys(parsed.data[0] || {});
        const isLegacyRivoLayout =
          !headers.includes('productName') &&
          headers.includes('subcategory') &&
          headers.includes('category') &&
          headers.includes('productCategory');
        const hasNameHeader = headers.includes('productName') || isLegacyRivoLayout;
        const hasUsefulHeader = headers.some(header =>
          ['quantity', 'purchasePrice', 'sellingPrice', 'mrp', 'ptr', 'pts', 'netRate'].includes(header)
        );

        const isRivoCatalogueLayout = headers.some(header =>
          ["brandId", "catalogProductId", "imageUrl", "categoryId", "verificationStatus"].includes(header)
        );
        if (!hasNameHeader || (!hasUsefulHeader && !isRivoCatalogueLayout)) {
          throw new Error(
            `CSV headers not recognised. Detected: ${headers.join(', ') || 'none'}. Include a product/item name and either a vendor quantity/price column or Rivo catalogue identifiers.`
          );
        }

        const products: ParsedProduct[] = [];
        for (const row of parsed.data) {
          const normalized = fieldNormalizer.normalizeInvoiceRow(row);
          const name = String(
            normalized.productName ?? (isLegacyRivoLayout ? normalized.subcategory : '') ?? ''
          ).trim();
          if (!name) continue;

          const quantity = parseNumber(normalized.quantity);
          const costPrice = parseNumber(normalized.purchasePrice);
          const sellingPrice = parseNumber(normalized.sellingPrice);
          const mrp = parseNumber(normalized.mrp);
          // Keep named supplier rows even when vendor selling price is absent. They can be imported as inactive offers until the vendor enters a selling price.

          const gst = parseNumber(normalized.gst);
          const category = String(normalized.category ?? '').trim() || null;
          const productCategory = String(normalized.productCategory ?? '').trim() || null;
          const subcategory = isLegacyRivoLayout ? null : (String(normalized.subcategory ?? '').trim() || null);
          const variant = String(normalized.variant ?? '').trim() || null;
          const packagingType = String(normalized.packagingType ?? '').trim() || null;
          const productDescription = String(normalized.description ?? '').trim() || null;
          const packSize = String(normalized.packSize ?? '').trim() || null;
          const categoryId = String(normalized.categoryId ?? '').trim() || null;
          const verificationStatus = String(normalized.verificationStatus ?? '').trim() || null;
          const batch = String(normalized.batch ?? '').trim() || null;
          const manufacturer = String(normalized.manufacturer ?? '').trim() || null;
          const brand = String(normalized.brand ?? '').trim() || null;

          products.push({
            name,
            quantity,
            costPrice,
            purchaseRate: costPrice ?? parseNumber(normalized.ptr),
            ptr: costPrice ?? parseNumber(normalized.ptr),
            pts: parseNumber(normalized.pts),
            scheme: String(normalized.scheme ?? '').trim() || null,
            schemeDiscount: parseNumber(normalized.schemeDiscount),
            netRate: parseNumber(normalized.netRate),
            cgst: parseNumber(normalized.cgst),
            sgst: parseNumber(normalized.sgst),
            igst: parseNumber(normalized.igst),
            sellingPrice,
            mrp,
            expiry: normalizeExpiryDate(normalized.expiry),
            batch,
            manufacturer,
            brand,
            catalogProductId: String(normalized.catalogProductId ?? '').trim() || null,
            imageUrl: String(normalized.imageUrl ?? '').trim() || null,
            description: productDescription,
            categoryId,
            verificationStatus,
            rawText: Object.values(row).filter(value => value !== null && value !== undefined && String(value).trim() !== '').join(' | '),
            category,
            sourceCategory: category,
            productCategory,
            subcategory,
            variant,
            packagingType,
            // Pack size is a physical quantity, not a flavour/variant or selling UOM.
            packSize,
            barcode: String(normalized.barcode ?? '').trim() || null,
            sku: String(normalized.sku ?? '').trim() || null,
            gstRate: gst,
            gstSlab: gst !== null ? `${gst}%` : null,
            gstPercent: gst,
            hsnCode: String(normalized.hsn ?? '').trim() || null,
            weight: String(normalized.weight ?? '').trim() || null,
            unit: String(normalized.unit ?? '').trim() || null,
            confidence: 100,
            manufacturingDate: normalizeDate(normalized.manufacturingDate ?? normalized.mfgDate),
            mfgDate: normalizeDate(normalized.manufacturingDate ?? normalized.mfgDate),
            lowStockThreshold: parseNumber(normalized.lowStockThreshold),
            notes: String(normalized.notes ?? '').trim() || null,
            prescriptionRequired: parseBoolean(normalized.prescriptionRequired)
          });
        }

        if (products.length === 0) {
          throw new Error(
            'The CSV headers were recognised, but no product rows were valid. Each row needs a product name and at least one quantity or price value.'
          );
        }

        resolve(products);
      } catch (error) {
        reject(error);
      }
    };

    reader.onerror = () => reject(new Error('Could not read the CSV file. Please save it as UTF-8 CSV and try again.'));
    reader.readAsText(file, 'UTF-8');
  });
}
