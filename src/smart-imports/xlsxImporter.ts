import { unzipSync } from 'fflate';
import Papa from 'papaparse';
import { parseCsvFile } from './csvImporter';
import { normalizeHeaders } from './fieldNormalizer';

const OFFICE_REL_NS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';

function localElements(parent: Document | Element, name: string): Element[] {
  return Array.from(parent.getElementsByTagNameNS('*', name));
}

function parseXml(bytes: Uint8Array, path: string): Document {
  const xml = new TextDecoder().decode(bytes);
  const document = new DOMParser().parseFromString(xml, 'application/xml');
  if (document.getElementsByTagName('parsererror').length) {
    throw new Error(`The Excel workbook contains invalid XML in ${path}.`);
  }
  return document;
}

function normalizeZipPath(path: string): string {
  const parts: string[] = [];
  for (const part of path.replace(/\\/g, '/').split('/')) {
    if (!part || part === '.') continue;
    if (part === '..') parts.pop();
    else parts.push(part);
  }
  return parts.join('/');
}

function columnIndex(cellReference: string): number {
  const letters = cellReference.match(/^[A-Z]+/i)?.[0]?.toUpperCase();
  if (!letters) return 0;
  let result = 0;
  for (const letter of letters) result = result * 26 + letter.charCodeAt(0) - 64;
  return result - 1;
}

function excelSerialToIso(value: string): string {
  const serial = Number(value);
  if (!Number.isFinite(serial) || serial < 1 || serial > 100000) return value;
  const date = new Date(Date.UTC(1899, 11, 30) + Math.floor(serial) * 86400000);
  return date.toISOString().slice(0, 10);
}

function findWorksheetPath(files: Record<string, Uint8Array>): string {
  const workbookPath = 'xl/workbook.xml';
  const relsPath = 'xl/_rels/workbook.xml.rels';
  if (!files[workbookPath]) throw new Error('This XLSX workbook is missing xl/workbook.xml.');
  if (!files[relsPath]) throw new Error('This XLSX workbook is missing its worksheet relationships.');

  const workbook = parseXml(files[workbookPath], workbookPath);
  const firstSheet = localElements(workbook, 'sheet')[0];
  if (!firstSheet) throw new Error('No worksheet was found in this Excel workbook.');

  const relationshipId =
    firstSheet.getAttributeNS(OFFICE_REL_NS, 'id') ||
    firstSheet.getAttribute('r:id') ||
    firstSheet.getAttribute('id');
  if (!relationshipId) throw new Error('The first worksheet has no relationship identifier.');

  const relationships = parseXml(files[relsPath], relsPath);
  const relationship = localElements(relationships, 'Relationship')
    .find(node => node.getAttribute('Id') === relationshipId);
  const target = relationship?.getAttribute('Target');
  if (!target) throw new Error('The first worksheet target could not be resolved.');

  const resolved = target.startsWith('/')
    ? normalizeZipPath(target)
    : normalizeZipPath(`xl/${target}`);
  if (!files[resolved]) throw new Error(`The worksheet file ${resolved} is missing from the workbook.`);
  return resolved;
}

function readSharedStrings(files: Record<string, Uint8Array>): string[] {
  const bytes = files['xl/sharedStrings.xml'];
  if (!bytes) return [];
  const document = parseXml(bytes, 'xl/sharedStrings.xml');
  return localElements(document, 'si').map(item =>
    localElements(item, 't').map(node => node.textContent ?? '').join('')
  );
}

function readCellValue(cell: Element, sharedStrings: string[]): string {
  const type = cell.getAttribute('t');
  if (type === 'inlineStr') {
    return localElements(cell, 't').map(node => node.textContent ?? '').join('');
  }

  const value = localElements(cell, 'v')[0]?.textContent ?? '';
  if (type === 's') {
    const index = Number(value);
    return Number.isInteger(index) ? (sharedStrings[index] ?? '') : '';
  }
  if (type === 'b') return value === '1' ? 'TRUE' : 'FALSE';
  return value;
}

function scoreHeaderRow(row: string[]): number {
  const headers = normalizeHeaders(row);
  const hasName = headers.includes('productName');
  const hasQuantityOrPrice = headers.some(header =>
    ['quantity', 'purchasePrice', 'sellingPrice', 'mrp', 'ptr', 'pts', 'netRate'].includes(header)
  );
  const isRivoLayout = headers.some(header =>
    ['catalogProductId', 'imageUrl', 'categoryId', 'verificationStatus'].includes(header)
  );
  return hasName && (hasQuantityOrPrice || isRivoLayout)
    ? 100 + headers.filter(Boolean).length
    : 0;
}

export async function parseXlsxFile(file: File) {
  if (!file.name.toLowerCase().endsWith('.xlsx')) {
    throw new Error('Only modern .xlsx workbooks are supported. Open legacy .xls files in Excel or LibreOffice and save them as .xlsx.');
  }
  if (file.size > 20 * 1024 * 1024) {
    throw new Error('The Excel workbook is larger than the 20 MB Smart Import limit.');
  }

  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(new Uint8Array(await file.arrayBuffer()));
  } catch {
    throw new Error('Could not open this Excel workbook. Make sure it is a valid, unencrypted .xlsx file.');
  }

  const expandedSize = Object.values(files).reduce((total, bytes) => total + bytes.length, 0);
  if (expandedSize > 60 * 1024 * 1024) {
    throw new Error('The expanded Excel workbook is too large to process safely.');
  }

  const worksheetPath = findWorksheetPath(files);
  const worksheet = parseXml(files[worksheetPath], worksheetPath);
  const sharedStrings = readSharedStrings(files);
  const rowNodes = localElements(worksheet, 'sheetData').flatMap(data => localElements(data, 'row'));
  const rows: string[][] = [];

  for (const rowNode of rowNodes) {
    const row: string[] = [];
    for (const cell of localElements(rowNode, 'c')) {
      const index = columnIndex(cell.getAttribute('r') || '');
      row[index] = readCellValue(cell, sharedStrings);
    }
    rows.push(Array.from({ length: row.length }, (_, index) => row[index] ?? ''));
  }

  let headerIndex = -1;
  let bestScore = 0;
  for (let index = 0; index < Math.min(rows.length, 25); index++) {
    const score = scoreHeaderRow(rows[index] || []);
    if (score > bestScore) {
      bestScore = score;
      headerIndex = index;
    }
  }
  if (headerIndex < 0) {
    throw new Error('Could not identify the Excel header row. Include a product/item/description column and a quantity or price column.');
  }

  const headers = rows[headerIndex];
  const normalizedHeaders = normalizeHeaders(headers);
  const dateColumnIndexes = new Set(
    normalizedHeaders.flatMap((header, index) =>
      ['expiry', 'manufacturingDate'].includes(header) ? [index] : []
    )
  );

  const maxColumns = Math.max(...rows.map(row => row.length));
  const csvRows = rows.map((row, rowIndex) => {
    const values = Array.from({ length: maxColumns }, (_, index) => row[index] ?? '');
    if (rowIndex > headerIndex) {
      for (const index of dateColumnIndexes) {
        const value = values[index];
        if (value && /^\d+(?:\.\d+)?$/.test(value)) {
          values[index] = excelSerialToIso(value);
        }
      }
    }
    return values;
  });

  const csv = Papa.unparse(csvRows);
  if (!csv.trim()) throw new Error('The first worksheet does not contain any importable rows.');
  const csvFile = new File([csv], file.name.replace(/\.xlsx$/i, '.csv'), { type: 'text/csv' });
  return parseCsvFile(csvFile);
}
