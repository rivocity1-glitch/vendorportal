/** Reconstruct supplier invoice items from native PDF.js coordinate-tagged text. */
interface TextToken { text: string; x: number; y: number; }
export interface StructuredRow {
  Product?: string; HSN?: string; Qty?: string; Unit?: string;
  Rate?: string; Amount?: string; GST?: string; MRP?: string;
}
function parseTokens(rawText: string): TextToken[] {
  const tokens: TextToken[] = [];
  for (const line of rawText.split(/\r?\n/)) {
    const match = line.trim().match(/^\[(-?\d+(?:\.\d+)?),\s*(-?\d+(?:\.\d+)?)\]\s*(.*)$/);
    if (match?.[3]?.trim()) tokens.push({ x: Number(match[1]), y: Number(match[2]), text: match[3].trim() });
  }
  return tokens;
}
function numericValue(tokens: TextToken[]): string {
  const values = tokens.map(t => t.text.replace(/^₹|^rs\.?/i, '').trim())
    .filter(value => /^-?\d[\d,]*(?:\.\d+)?$/.test(value));
  return values[values.length - 1] || '';
}
function buildItemRow(tokens: TextToken[]): StructuredRow | null {
  const productTokens = tokens.filter(t => t.x >= 40 && t.x < 135).sort((a, b) => a.y - b.y || a.x - b.x);
  const productText = productTokens.map(t => t.text).join(' ').replace(/\s+/g, ' ').trim();
  if (!productText || /^(?:total|subtotal|grand total)$/i.test(productText)) return null;

  const hsnTokens = tokens.filter(t => t.x >= 135 && t.x < 190);
  const qtyTokens = tokens.filter(t => t.x >= 190 && t.x < 245);
  const unitTokens = tokens.filter(t => t.x >= 245 && t.x < 270);
  const rateTokens = tokens.filter(t => t.x >= 270 && t.x < 315);
  const gstTokens = tokens.filter(t => t.x >= 315 && t.x < 350);
  const amountTokens = tokens.filter(t => t.x >= 350);

  const hsn = hsnTokens.map(t => t.text).find(v => /^\d{4,8}$/.test(v))
    || productText.match(/\bHSN\s*(\d{4,8})\b/i)?.[1] || '';
  const qty = numericValue(qtyTokens);
  const rate = numericValue(rateTokens);
  const amount = numericValue(amountTokens);
  const gst = gstTokens.map(t => t.text).join(' ').match(/(\d+(?:\.\d+)?)\s*%/)?.[1] || '';
  const unit = unitTokens.map(t => t.text).join(' ').trim();
  const mrp = productText.match(/\bMRP\s*\(?\s*(\d+(?:\.\d{1,2})?)\s*\)?/i)?.[1] || '';

  if (!qty || !/^\d/.test(qty)) return null;
  return {
    Product: productText,
    HSN: hsn,
    Qty: qty,
    Unit: unit === '-' ? '' : unit,
    Rate: rate,
    Amount: amount,
    GST: gst,
    MRP: mrp
  };
}
export function reconstructInvoiceTable(fullText: string): StructuredRow[] {
  if (!fullText?.trim()) return [];
  const tokens = parseTokens(fullText);
  if (!tokens.length) return [];

  // The invoice's item serial numbers are in the first column at x≈28.5.
  // HSNs and quantities are in later columns, so they cannot become anchors.
  const anchors = tokens.filter(t => t.x < 40 && /^\d{1,2}$/.test(t.text)).sort((a, b) => a.y - b.y);
  const unique = anchors.filter((a, i) => i === 0 || Math.abs(a.y - anchors[i - 1].y) > 5);
  const result: StructuredRow[] = [];

  for (let i = 0; i < unique.length; i++) {
    const anchor = unique[i];
    const previous = unique[i - 1];
    const next = unique[i + 1];
    const top = previous ? (previous.y + anchor.y) / 2 : anchor.y - 9;
    const bottom = next ? (anchor.y + next.y) / 2 : anchor.y + 17;
    const rowTokens = tokens.filter(t => t.y >= top && t.y < bottom && t.x >= 40);
    const item = buildItemRow(rowTokens);
    if (item) result.push(item);
  }
  return result;
}
