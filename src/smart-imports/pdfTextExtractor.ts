import * as pdfjsLib from 'pdfjs-dist';
import { TextItem, TextMarkedContent } from 'pdfjs-dist/types/src/display/api';

pdfjsLib.GlobalWorkerOptions.workerSrc = new URL(
  'pdfjs-dist/build/pdf.worker.mjs',
  import.meta.url
).toString();

function isTextItem(item: TextItem | TextMarkedContent): item is TextItem {
  return 'str' in item;
}

/**
 * Emit one text item per line with page-global top-left coordinates.
 * Real newline separators are required by tableReconstructor's line parser.
 */
export async function extractPdfText(file: File): Promise<string> {
  const pdf = await pdfjsLib.getDocument({ data: await file.arrayBuffer() }).promise;
  const pages: string[] = [];
  let pageOffset = 0;

  for (let pageNum = 1; pageNum <= pdf.numPages; pageNum++) {
    const page = await pdf.getPage(pageNum);
    const viewport = page.getViewport({ scale: 1 });
    const content = await page.getTextContent();
    const tokens: string[] = [];

    for (const item of content.items) {
      if (!isTextItem(item)) continue;
      const value = item.str.replace(/[\r\n]+/g, ' ').trim();
      if (!value) continue;

      const x = Number(item.transform[4]);
      const pdfY = Number(item.transform[5]);
      if (!Number.isFinite(x) || !Number.isFinite(pdfY)) continue;

      const y = pageOffset + viewport.height - pdfY;
      tokens.push(`[${x.toFixed(2)},${y.toFixed(2)}] ${value}`);
    }

    pages.push(tokens.join('\n'));
    pageOffset += viewport.height + 100;
  }

  return pages.filter(Boolean).join('\n');
}
