import { ExtractError } from './contract';
import { parseJson } from './meta';

export const DATA_API_BASE = 'https://balo.expert/api/1.1/obj/';
export const PAGE_LIMIT = 100;
/** Bubble rejects a search whose `cursor + limit` passes this. */
export const BUBBLE_SEARCH_LIMIT = 50_000;
export const MAX_CONCURRENT_REQUESTS = 2;
export const MAX_ATTEMPTS = 6;
export const REQUEST_TIMEOUT_MS = 60_000;

const MAX_RETRY_AFTER_MS = 60_000;
const MAX_BACKOFF_MS = 30_000;
const BASE_BACKOFF_MS = 1_000;

/** Half-open `[from, to)`; a null `from` is unbounded below. */
export interface CreatedWindow {
  from: Date | null;
  to: Date;
}

export interface BubbleResult {
  _id: string;
  'Created Date': string;
  'Modified Date'?: string;
  [key: string]: unknown;
}

export interface BubblePage {
  results: BubbleResult[];
  count: number;
  remaining: number;
}

export interface DataClient {
  fetchPage(typeKey: string, window: CreatedWindow, cursor: number): Promise<BubblePage>;
}

export interface DataClientOptions {
  token: string;
  fetchImpl: typeof fetch;
  sleep: (ms: number) => Promise<void>;
}

export class BubbleHttpError extends ExtractError {
  readonly status: number;

  constructor(status: number) {
    super(`Bubble data request failed: HTTP ${status}`);
    this.name = 'BubbleHttpError';
    this.status = status;
  }
}

/** The single "this type is not exposed through the Data API" predicate. */
export function isNotExposedStatus(status: number): boolean {
  return status === 401 || status === 403 || status === 404;
}

export function buildPageUrl(typeKey: string, window: CreatedWindow, cursor: number): string {
  const constraints: { key: string; constraint_type: string; value: string }[] = [
    { key: 'Created Date', constraint_type: 'less than', value: window.to.toISOString() },
  ];
  if (window.from !== null) {
    // Bubble has no ">=" and stores milliseconds, so one millisecond earlier makes the bound inclusive.
    constraints.push({
      key: 'Created Date',
      constraint_type: 'greater than',
      value: new Date(window.from.getTime() - 1).toISOString(),
    });
  }
  const params = new URLSearchParams({
    limit: String(PAGE_LIMIT),
    cursor: String(cursor),
    sort_field: 'Created Date',
    descending: 'false',
    constraints: JSON.stringify(constraints),
  });
  return `${DATA_API_BASE}${encodeURIComponent(typeKey)}?${params.toString()}`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function shapeError(path: string): ExtractError {
  return new ExtractError(`Bubble data response has an unexpected shape: ${path}`);
}

function parseResult(value: unknown, path: string): BubbleResult {
  if (!isRecord(value)) throw shapeError(path);
  const id = value._id;
  if (typeof id !== 'string') throw shapeError(`${path}._id`);
  const created = value['Created Date'];
  if (typeof created !== 'string' || Number.isNaN(Date.parse(created))) {
    throw shapeError(`${path}["Created Date"]`);
  }
  const modified = value['Modified Date'];
  if (
    modified !== undefined &&
    (typeof modified !== 'string' || Number.isNaN(Date.parse(modified)))
  ) {
    throw shapeError(`${path}["Modified Date"]`);
  }
  return value as BubbleResult;
}

function parseCount(value: unknown, path: string): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0) throw shapeError(path);
  return value;
}

/** Narrows an untrusted Data API page. Errors name the path, never the value. */
export function parsePage(json: unknown): BubblePage {
  if (!isRecord(json)) throw shapeError('$');
  const response = json.response;
  if (!isRecord(response)) throw shapeError('$.response');
  const { results } = response;
  if (!Array.isArray(results)) throw shapeError('$.response.results');
  return {
    results: results.map((r: unknown, i: number) => parseResult(r, `$.response.results[${i}]`)),
    count: parseCount(response.count, '$.response.count'),
    remaining: parseCount(response.remaining, '$.response.remaining'),
  };
}

function createLimiter(limit: number): <T>(task: () => Promise<T>) => Promise<T> {
  let active = 0;
  const waiting: (() => void)[] = [];

  async function acquire(): Promise<void> {
    if (active < limit) {
      active += 1;
      return;
    }
    // The releasing task hands its slot straight to the next waiter, so `active` stays put.
    await new Promise<void>((resolve) => waiting.push(resolve));
  }

  function release(): void {
    const next = waiting.shift();
    if (next === undefined) {
      active -= 1;
      return;
    }
    next();
  }

  return async <T>(task: () => Promise<T>): Promise<T> => {
    await acquire();
    try {
      return await task();
    } finally {
      release();
    }
  };
}

function retryDelayMs(attempt: number, retryAfter: string | null): number {
  if (retryAfter !== null) {
    const seconds = Number(retryAfter);
    if (Number.isFinite(seconds) && seconds >= 0) {
      return Math.min(MAX_RETRY_AFTER_MS, seconds * 1_000);
    }
  }
  return Math.min(MAX_BACKOFF_MS, BASE_BACKOFF_MS * 2 ** (attempt - 1));
}

function isRetryableStatus(status: number): boolean {
  return status === 429 || status >= 500;
}

type AttemptOutcome =
  | { kind: 'ok'; page: BubblePage }
  | { kind: 'retry'; error: ExtractError; retryAfter: string | null }
  | { kind: 'fatal'; error: ExtractError };

export function createDataClient(options: DataClientOptions): DataClient {
  const { token, fetchImpl, sleep } = options;
  const limited = createLimiter(MAX_CONCURRENT_REQUESTS);

  async function attemptOnce(url: string): Promise<AttemptOutcome> {
    let res: Response;
    let body = '';
    try {
      res = await fetchImpl(url, {
        headers: { Authorization: `Bearer ${token}` },
        redirect: 'error',
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
      if (res.ok) body = await res.text();
    } catch {
      return {
        kind: 'retry',
        error: new ExtractError('Bubble data request failed: network'),
        retryAfter: null,
      };
    }
    if (res.ok) {
      return {
        kind: 'ok',
        page: parsePage(parseJson(body, 'Bubble data response was not valid JSON')),
      };
    }
    await res.body?.cancel().catch(() => undefined);
    const error = new BubbleHttpError(res.status);
    if (isRetryableStatus(res.status)) {
      return { kind: 'retry', error, retryAfter: res.headers.get('Retry-After') };
    }
    return { kind: 'fatal', error };
  }

  async function fetchWithRetry(url: string, attempt: number): Promise<BubblePage> {
    const outcome = await limited(() => attemptOnce(url));
    if (outcome.kind === 'ok') return outcome.page;
    if (outcome.kind === 'fatal' || attempt >= MAX_ATTEMPTS) throw outcome.error;
    await sleep(retryDelayMs(attempt, outcome.retryAfter));
    return fetchWithRetry(url, attempt + 1);
  }

  return {
    fetchPage: (typeKey, window, cursor) =>
      fetchWithRetry(buildPageUrl(typeKey, window, cursor), 1),
  };
}
