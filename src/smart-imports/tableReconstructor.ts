/** Invoice table reconstruction for native PDF text and OCR line output. */
interface TextToken { text: string; x: number; y: number; }
export interface StructuredRow {
  Product?: string; HSN?: string; Qty?: string; Unit?: string;
  Rate?: string; Amount?: string; MRP?: string;
  [key: string]: string | undefined;
}
type ColumnKind = 'product' | 'hsn' | 'qty' | 'unit' | 'rate' | 'amount' | 'mrp' | 'other';
interface HeaderColumn { x: number; kind: ColumnKind; }
interface TextRow { y: number; tokens: TextToken[]; }

const NUMBER = /^₹?\\s*-?\\d[\\d,]*(?:\\.\\d+)?$/;
const CURRENCY_ONLY = /^(?:₹|rs\\.?|inr)$/i;
const FOOTER = /\\b(sub\\s*total|grand\\s*total|net\\s*total|total\\s*amount|amount\\s*payable|balance\\s*due|round\\s*off|taxable\\s*value|total\\s*tax|cgst|sgst|igst|cess|bank\\s*details|terms\\s*(?:and|&)\\s*conditions|authori[sz]ed\\s*signatory|thank\\s*you)\\b/i;
const METADATA = /\\b(invoice\\s*(?:no|number|date)|bill\\s*(?:no|number|date)|gstin|pan\\s*no|phone|mobile|email|ship\\s*to|bill\\s*to|state\\s*code|customer\\s*name)\\b/i;

function parseTokens(rawText: string): { tokens: TextToken[]; hasCoordinates: boolean } {
  const tokens: TextToken[] = [];
  let hasCoordinates = false;
  rawText.split(/\\r?\\n/).forEach((line, index) => {
    const value = line.trim();
    if (!value) return;
    const match = value.match(/^\\[(-?\\d+(?:\\.\\d+)?),\\s*(-?\\d+(?:\\.\\d+)?)\\]\\s*(.*)$/);
    if (match) {
      hasCoordinates = true;
      if (match[3].trim()) tokens.push({ x: Number(match[1]), y: Number(match[2]), text: match[3].trim() });
    } else {
      tokens.push({ x: 0, y: index * 16, text: value });
    }
  });
  return { tokens, hasCoordinates };
}

function clusterRows(tokens: TextToken[], tolerance: number): TextRow[] {
  const sorted = [...tokens].sort((a, b) => a.y - b.y || a.x - b.x);
  const rows: TextRow[] = [];
  for (const token of sorted) {
    let row = rows.find(candidate => Math.abs(candidate.y - token.y) <= tolerance);
    if (!row) { row = { y: token.y, tokens: [] }; rows.push(row); }
    row.tokens.push(token);
  }
  return rows.sort((a, b) => a.y - b.y).map(row => ({
    ...row, tokens: row.tokens.sort((a, b) => a.x - b.x)
  }));
}

function headerKind(text: string): ColumnKind | null {
  const value = text.toLowerCase().replace(/[^a-z0-9]/g, '');
  if (/^(#|srno|item|items|itemname|product|productname|description|particulars|itemdescription)$/.test(value)) return 'product';
  if (/^(hsn|hsncode|sac|saccode|hsnsac)$/.test(value)) return 'hsn';
  if (/^(qty|quantity|qnty|nos|units)$/.test(value)) return 'qty';
  if (/^(uom|unit|pack)$/.test(value)) return 'unit';
  if (/^(rate|price|unitprice|priceunit|purchaseprice)$/.test(value)) return 'rate';
  if (/^(amount|amounts|amountrs|value|netamount|totalamount)$/.test(value)) return 'amount';
  if (/^(mrp|maximumretailprice)$/.test(value)) return 'mrp';
  return null;
}

function isHeaderRow(row: TextRow): boolean {
  const kinds = new Set(row.tokens.map(token => headerKind(token.text)).filter(Boolean));
  return kinds.has('product') && (kinds.has('qty') || kinds.has('rate') || kinds.has('amount'));
}
function buildHeaderColumns(row: TextRow): HeaderColumn[] {
  return row.tokens.map(token => ({ x: token.x, kind: headerKind(token.text) }))
    .filter((column): column is HeaderColumn => column.kind !== null)
    .sort((a, b) => a.x - b.x);
}
function nearestColumn(x: number, columns: HeaderColumn[]): ColumnKind {
  let nearest = columns[0], distance = Math.abs(x - columns[0].x);
  for (const column of columns.slice(1)) {
    const next = Math.abs(x - column.x);
    if (next < distance) { nearest = column; distance = next; }
  }
  return nearest.kind;
}
function cleanCell(tokens: string[]): string {
  return tokens.join(' ').replace(/\\s+/g, ' ').replace(/\\s+([,.;:])/g, '$1').trim();
}
function isNoiseProductName(value: string): boolean {
  const text = value.trim();
  if (!text || CURRENCY_ONLY.test(text) || NUMBER.test(text)) return true;
  if (/^(?:rs\\.?\\s*)?\\d[\\d,]*(?:\\.\\d+)?\\s*(?:only)?$/i.test(text)) return true;
  if (/^(total|subtotal|grand total|net amount|amount payable)$/i.test(text)) return true;
  return METADATA.test(text) || FOOTER.test(text);
}
function structuredFromCells(cells: Map<ColumnKind, string[]>): StructuredRow | null {
  const product = cleanCell(cells.get('product') || []);
  if (isNoiseProductName(product)) return null;
  const row: StructuredRow = { Product: product };
  const assign = (kind: ColumnKind, key: keyof StructuredRow) => {
    const value = cleanCell(cells.get(kind) || []);
    if (value) row[key] = value;
  };
  assign('hsn', 'HSN'); assign('qty', 'Qty'); assign('unit', 'Unit');
  assign('rate', 'Rate'); assign('amount', 'Amount'); assign('mrp', 'MRP');
  return row.Qty || row.Rate || row.Amount || row.HSN || row.MRP ? row : null;
}

function parseCoordinateTable(rows: TextRow[]): StructuredRow[] {
  const headerIndex = rows.findIndex(isHeaderRow);
  if (headerIndex < 0) return [];
  const columns = buildHeaderColumns(rows[headerIndex]);
  if (!columns.some(column => column.kind === 'product')) return [];
  const result: StructuredRow[] = [];
  for (const row of rows.slice(headerIndex + 1)) {
    const lineText = row.tokens.map(token => token.text).join(' ').trim();
    if (!lineText) continue;
    if (FOOTER.test(lineText)) break;
    if (METADATA.test(lineText) || isHeaderRow(row)) continue;
    const cells = new Map<ColumnKind, string[]>();
    for (const token of row.tokens) {
      if (CURRENCY_ONLY.test(token.text)) continue;
      const kind = nearestColumn(token.x, columns);
      cells.set(kind, [...(cells.get(kind) || []), token.text]);
    }
    const structured = structuredFromCells(cells);
    if (structured) { result.push(structured); continue; }
    const continuation = cleanCell(cells.get('product') || []);
    if (result.length && continuation && !isNoiseProductName(continuation) && !NUMBER.test(continuation)) {
      result[result.length - 1].Product = `${result[result.length - 1].Product} ${continuation}`.trim();
    }
  }
  return result;
}

function parsePlainTextRows(rows: TextRow[]): StructuredRow[] {
  const headerIndex = rows.findIndex(isHeaderRow);
  if (headerIndex < 0) return [];
  const result: StructuredRow[] = [];
  for (const row of rows.slice(headerIndex + 1)) {
    const line = row.tokens.map(token => token.text).join(' ').replace(/\\s+/g, ' ').trim();
    if (!line) continue;
    if (FOOTER.test(line)) break;
    if (METADATA.test(line) || isHeaderRow(row)) continue;
    const parts = line.split(/\\s{2,}|\\s+\\|\\s+/).map(part => part.trim()).filter(Boolean);
    const product = parts[0] || '';
    if (isNoiseProductName(product) || !parts.slice(1).some(part => NUMBER.test(part))) continue;
    const numericValues = parts.slice(1).filter(part => NUMBER.test(part));
    const rowResult: StructuredRow = { Product: product };
    if (numericValues[0]) rowResult.Qty = numericValues[0];
    if (numericValues[1]) rowResult.Rate = numericValues[1];
    if (numericValues[2]) rowResult.Amount = numericValues[2];
    result.push(rowResult);
  }
  return result;
}
export function reconstructInvoiceTable(fullText: string): StructuredRow[] {
  if (!fullText?.trim()) return [];
  const parsed = parseTokens(fullText);
  if (!parsed.tokens.length) return [];
  const rows = clusterRows(parsed.tokens, parsed.hasCoordinates ? 3.5 : 0.5);
  return parsed.hasCoordinates ? parseCoordinateTable(rows) : parsePlainTextRows(rows);
}
