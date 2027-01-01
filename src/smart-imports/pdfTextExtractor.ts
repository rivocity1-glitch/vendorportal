import * as pdfjsLib from 'pdfjs-dist';
import { TextItem, TextMarkedContent } from 'pdfjs-dist/types/src/display/api';

// Configure PDF.js worker through Vite's ESM asset bundling.
pdfjsLib.GlobalWorkerOptions.workerSrc = new URL(
  'pdfjs-dist/build/pdf.worker.mjs',
  import.meta.url
).toString();

function isTextItem(item: TextItem | TextMarkedContent): item is TextItem {
  return 'str' in item;
}

/**
 * Extract native PDF text as coordinate-tagged tokens.
 *
 * Keeping each token's X/Y position is important: joining all text on a line
 * loses the column boundaries that distinguish a product description from
 * quantity, rate, amount and invoice totals.
 *
 * Coordinates are normalized so smaller Y values are nearer the top of page.
 */
export async function extractPdfText(file: File): Promise<string> {
  const arrayBuffer = await file.arrayBuffer();
  const pdf = await pdfjsLib.getDocument({ data: arrayBuffer }).promise;
  const pages: string[] = [];

  for (let pageNum = 1; pageNum <= pdf.numPages; pageNum++) {
    const page = await pdf.getPage(pageNum);
    const content = await page.getTextContent();
    const tokens: string[] = [];

    for (const item of content.items) {
      if (!isTextItem(item)) continue;
      const value = item.str.replace(/[\r\n]+/g, ' ').trim();
      if (!value) continue;

      const x = Number(item.transform[4]);
      const y = -Number(item.transform[5]);
      if (!Number.isFinite(x) || !Number.isFinite(y)) continue;

      // Preserve coordinates at sub-point precision for row/column grouping.
      tokens.push(`[${x.toFixed(2)},${y.toFixed(2)}] ${value}`);
    }

    pages.push(tokens.join('\n'));
  }

  return pages.filter(Boolean).join('\n');
}
