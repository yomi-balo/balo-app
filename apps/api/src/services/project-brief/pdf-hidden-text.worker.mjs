/**
 * Worker-thread body of the project-brief hidden-text check. It parses ONE PDF with pdf.js and
 * posts back three numbers; the thread owning it is terminated by `pdf-hidden-text.ts` when the
 * shared time budget runs out, so a decompression bomb dies here and never blocks the API's
 * event loop.
 *
 * Plain ESM on purpose: a worker is loaded by Node, not by tsx/vitest/the bundler, so this file
 * is the same bytes in dev, under test and in `dist/` (tsup copies it next to `index.js`).
 * Imports only `node:` built-ins and pdfjs-dist, resolved from node_modules.
 *
 * Input (workerData): { data: Uint8Array, maxPages: number, tinyFontPt: number }
 * Output (one message): { ok: true, tiny, offpage, pagesInspected } | { ok: false, errorName }
 * Never posts file content.
 */
import { parentPort, workerData } from 'node:worker_threads';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';

function countVisibleChars(text) {
  let count = 0;
  for (const ch of text) {
    if (ch.trim() !== '') count += 1;
  }
  return count;
}

function isTextItem(item) {
  return (
    typeof item === 'object' &&
    item !== null &&
    typeof item.str === 'string' &&
    Array.isArray(item.transform)
  );
}

/** The characters pdf.js extracted from one page, and how many of them are under `tinyFontPt`. */
function countExtractedChars(items, tinyFontPt) {
  let total = 0;
  let tiny = 0;
  for (const item of items) {
    if (!isTextItem(item)) continue;
    const chars = countVisibleChars(item.str);
    const [, , c = 0, d = 0] = item.transform;
    total += chars;
    if (Math.hypot(c, d) < tinyFontPt) tiny += chars;
  }
  return { total, tiny };
}

/** Every character the page's content stream draws, whether or not it lands on the page. */
function countDrawnChars(operatorList) {
  let drawn = 0;
  operatorList.fnArray.forEach((fn, index) => {
    if (fn !== pdfjs.OPS.showText) return;
    const args = operatorList.argsArray[index];
    const glyphs = Array.isArray(args) ? args[0] : undefined;
    if (!Array.isArray(glyphs)) return;
    for (const glyph of glyphs) {
      const unicode = glyph?.unicode;
      if (typeof unicode === 'string') drawn += countVisibleChars(unicode);
    }
  });
  return drawn;
}

/**
 * One page at a time: a page's parse memory is released before the next begins. Annotations are
 * left out of the operator list, so a filled-in form field or a FreeText note (drawn by the
 * annotation, never part of the page's text content) is not mistaken for text placed off the page.
 */
async function inspectPage(doc, pageNumber, pageCount, tinyFontPt, totals) {
  if (pageNumber > pageCount) return totals;
  const page = await doc.getPage(pageNumber);
  try {
    const content = await page.getTextContent();
    const operatorList = await page.getOperatorList({
      annotationMode: pdfjs.AnnotationMode.DISABLE,
    });
    const extracted = countExtractedChars(content.items, tinyFontPt);
    // pdf.js drops every glyph that falls outside the page from its text content but not from
    // the content stream, so drawn minus extracted is the text placed off the page.
    totals.tiny += extracted.tiny;
    totals.offpage += Math.max(0, countDrawnChars(operatorList) - extracted.total);
    totals.pagesInspected += 1;
  } finally {
    page.cleanup();
  }
  return inspectPage(doc, pageNumber + 1, pageCount, tinyFontPt, totals);
}

async function scan({ data, maxPages, tinyFontPt }) {
  const loadingTask = pdfjs.getDocument({
    data,
    disableFontFace: true,
    useSystemFonts: false,
    isEvalSupported: false,
    maxImageSize: 0,
    stopAtErrors: false,
    verbosity: 0,
  });
  try {
    const doc = await loadingTask.promise;
    const pageCount = Math.min(doc.numPages, maxPages);
    const totals = await inspectPage(doc, 1, pageCount, tinyFontPt, {
      tiny: 0,
      offpage: 0,
      pagesInspected: 0,
    });
    return { ok: true, ...totals };
  } finally {
    await loadingTask.destroy().catch(() => undefined);
  }
}

scan(workerData).then(
  (result) => parentPort.postMessage(result),
  (error) =>
    parentPort.postMessage({
      ok: false,
      errorName: error instanceof Error ? error.name : 'unknown',
    })
);
