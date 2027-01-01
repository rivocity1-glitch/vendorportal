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
 * Coordinates use a top-left origin and include a page offset so rows from
 * different pages can never be merged into one visual row.
 */
export async function extractPdfText(file: File): Promise<string> {
  const arrayBuffer = await file.arrayBuffer();
  const pdf = await pdfjsLib.getDocument({ data: arrayBuffer }).promise;
  const pages: string[] = [];
  let pageOffset = 0;

  for (let pageNum = 1; pageNum <= pdf.numPages; pageNum++) {
    const page = await pdf.getPage(pageNum);
    const viewport = page.getViewport({ scale: 1 });
    const pageHeight = viewport.height;
    const content = await page.getTextContent();
    const tokens: string[] = [];

    for (const item of content.items) {
      if (!isTextItem(item)) continue;
      const value = item.str.replace(/[\\r\\n]+/g, ' ').trim();
      if (!value) continue;

      const x = Number(item.transform[4]);
      const pdfY = Number(item.transform[5]);
      if (!Number.isFinite(x) || !Number.isFinite(pdfY)) continue;

      // PDF coordinates start at bottom-left; reconstruction uses top-left.
      const y = pageOffset + (pageHeight - pdfY);
      tokens.push(`[${x.toFixed(2)},${y.toFixed(2)}] ${value}`);
    }

    pages.push(tokens.join('\\n'));
    pageOffset += pageHeight + 100;
  }

  return pages.filter(Boolean).join('\\n');
}
