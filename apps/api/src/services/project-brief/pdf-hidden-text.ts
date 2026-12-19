import { Worker } from 'node:worker_threads';
import { createLogger } from '@balo/shared/logging';
import { mapWithConcurrency } from '../../lib/map-with-concurrency.js';

const log = createLogger('project-brief-pdf-hidden-text');

/**
 * BAL-710 — the limits of the hidden-text check. `budgetMs` covers the WHOLE parse (every file),
 * so a hostile PDF cannot hold the worker: when it runs out the check stops and keeps what it
 * found.
 */
export const HIDDEN_TEXT_LIMITS = {
  maxPages: 50,
  budgetMs: 4000,
  tinyFontPt: 2,
  minChars: 10,
} as const;

/**
 * Heap ceiling of the scanning thread. pdf.js inflates streams into off-heap buffers that this
 * does not cap, so the process's RSS growth is watched too (`memoryGuard`).
 */
const WORKER_RESOURCE_LIMITS = {
  maxOldGenerationSizeMb: 256,
  maxYoungGenerationSizeMb: 32,
  stackSizeMb: 4,
} as const;

/** The scan is cut off once the process has grown this much since it started. */
const DEFAULT_MAX_RSS_GROWTH_BYTES = 512 * 1024 * 1024;
const MEMORY_POLL_MS = 50;

type HiddenTextSignal = 'hidden_text_tiny' | 'hidden_text_offpage';

export interface HiddenTextScan {
  signals: readonly HiddenTextSignal[];
}

export interface HiddenTextScanOptions {
  /** Overrides `HIDDEN_TEXT_LIMITS.budgetMs`; the scan's whole-parse time budget. */
  budgetMs?: number;
  /** Overrides the RSS growth, in bytes, at which a scan is cut off. */
  maxRssGrowthBytes?: number;
}

type WorkerReply = { ok: true; tiny: number; offpage: number } | { ok: false; errorName: string };

/**
 * Resolved beside this module: `src/` in dev and under test, and next to the bundled `index.js`
 * in `dist/` (the tsup build copies the file there).
 */
const WORKER_URL = new URL('./pdf-hidden-text.worker.mjs', import.meta.url);

/**
 * Parse one PDF in its own thread and resolve with its counts, or with `'timeout'` once
 * `timeoutMs` passes. The thread is always terminated, so a decompression bomb is cut off at the
 * budget and never runs on this thread's event loop. The thread gets a COPY of the bytes (the
 * model call still needs the originals); a failure to start it resolves as an error reply.
 */
function scanInWorker(
  data: Uint8Array,
  timeoutMs: number,
  maxRssGrowthBytes: number
): Promise<WorkerReply | 'timeout'> {
  return new Promise((resolve) => {
    const copy = new Uint8Array(data);
    let worker: Worker;
    try {
      worker = new Worker(WORKER_URL, {
        workerData: {
          data: copy,
          maxPages: HIDDEN_TEXT_LIMITS.maxPages,
          tinyFontPt: HIDDEN_TEXT_LIMITS.tinyFontPt,
        },
        transferList: [copy.buffer],
        resourceLimits: WORKER_RESOURCE_LIMITS,
      });
    } catch (error) {
      resolve({ ok: false, errorName: error instanceof Error ? error.name : 'unknown' });
      return;
    }

    let settled = false;
    const finish = (reply: WorkerReply | 'timeout'): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      clearInterval(memoryGuard);
      worker.terminate().catch(() => undefined);
      resolve(reply);
    };
    const timer = setTimeout(() => finish('timeout'), timeoutMs);
    const baselineRss = process.memoryUsage.rss();
    const memoryGuard = setInterval(() => {
      if (process.memoryUsage.rss() - baselineRss > maxRssGrowthBytes) {
        finish({ ok: false, errorName: 'MemoryLimit' });
      }
    }, MEMORY_POLL_MS);
    worker.once('message', (message: WorkerReply) => finish(message));
    worker.once('error', (error: Error) => finish({ ok: false, errorName: error.name }));
    worker.once('exit', (code) => finish({ ok: false, errorName: `WorkerExit${code}` }));
  });
}

/**
 * BAL-710 — flag text a reader cannot see: under 2pt, or placed outside the page (drawn by the
 * content stream but absent from pdf.js's page-clipped text content). An OCR text
 * layer (render mode 3 at body size, on the page) is neither, so a scanned brief raises nothing.
 *
 * Each file is parsed in a worker thread that is terminated when the shared budget runs out.
 * Fails open: a file that cannot be read, or a budget that runs out, gets no signal and a
 * one-line warn with the error class (or `timeout`) only. Never logs file names, keys or
 * extracted text.
 */
export async function scanPdfHiddenText(
  files: readonly { data: Uint8Array; mediaType: string }[],
  parseId: string,
  options: HiddenTextScanOptions = {}
): Promise<HiddenTextScan> {
  const pdfs = files.filter((file) => file.mediaType === 'application/pdf');
  if (pdfs.length === 0) return { signals: [] };

  const maxRssGrowthBytes = options.maxRssGrowthBytes ?? DEFAULT_MAX_RSS_GROWTH_BYTES;
  const deadline = Date.now() + (options.budgetMs ?? HIDDEN_TEXT_LIMITS.budgetMs);
  let exhausted = false;
  const found = new Set<HiddenTextSignal>();

  // Strictly sequential: the budget is shared, and a later file never starts once it is spent.
  await mapWithConcurrency(pdfs, 1, async (file) => {
    if (exhausted) return;
    const remaining = deadline - Date.now();
    const reply =
      remaining > 0 ? await scanInWorker(file.data, remaining, maxRssGrowthBytes) : 'timeout';
    if (reply === 'timeout') {
      exhausted = true;
      log.warn({ parseId, errorName: 'timeout' }, 'Project brief PDF hidden-text check timed out');
      return;
    }
    if (!reply.ok) {
      log.warn(
        { parseId, errorName: reply.errorName },
        'Project brief PDF hidden-text check failed — continuing without it'
      );
      return;
    }
    if (reply.tiny >= HIDDEN_TEXT_LIMITS.minChars) found.add('hidden_text_tiny');
    if (reply.offpage >= HIDDEN_TEXT_LIMITS.minChars) found.add('hidden_text_offpage');
  });

  const signals = (['hidden_text_tiny', 'hidden_text_offpage'] as const).filter((signal) =>
    found.has(signal)
  );
  if (signals.length > 0) {
    log.warn({ parseId, signals }, 'Project brief PDF holds hidden text');
  }
  return { signals };
}
