import { ExtractError } from './contract';
import { parseJson } from './meta';

const STRIPE_API_BASE = 'https://api.stripe.com';
const ALLOWED_PATHS: ReadonlySet<string> = new Set(['/v1/customers', '/v1/invoices']);
const STRIPE_API_VERSION = '2026-06-24.dahlia';
const PAGE_LIMIT = 100;
const MAX_ATTEMPTS = 4;
const REQUEST_TIMEOUT_MS = 30_000;
const BASE_BACKOFF_MS = 1_000;
const ERROR_TOKEN = /^[a-z0-9_]+$/;

export interface StripeReadOptions {
  key: string;
  fetchImpl: typeof fetch;
  sleep(ms: number): Promise<void>;
}

type StripeItem = Record<string, unknown>;

interface StripePage {
  data: StripeItem[];
  hasMore: boolean;
}

class StripeHttpError extends ExtractError {
  readonly status: number;

  constructor(path: string, status: number, detail: string) {
    super(`Stripe GET ${path} failed: HTTP ${status}${detail}`);
    this.name = 'StripeHttpError';
    this.status = status;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function shapeError(path: string, at: string): ExtractError {
  return new ExtractError(`Stripe ${path} response has an unexpected shape: ${at}`);
}

function parsePage(json: unknown, path: string): StripePage {
  if (!isRecord(json)) throw shapeError(path, '$');
  const { data, has_more: hasMore } = json;
  if (!Array.isArray(data)) throw shapeError(path, '$.data');
  if (typeof hasMore !== 'boolean') throw shapeError(path, '$.has_more');
  const items = data.map((item: unknown, index): StripeItem => {
    if (!isRecord(item) || typeof item['id'] !== 'string') {
      throw shapeError(path, `$.data[${index}].id`);
    }
    return item;
  });
  if (hasMore && items.length === 0) throw shapeError(path, '$.data');
  return { data: items, hasMore };
}

/** Only Stripe's own error `type` and `code` tokens are kept; the body can echo customer data. */
function errorDetail(body: string): string {
  try {
    const parsed: unknown = JSON.parse(body);
    const error = isRecord(parsed) ? parsed['error'] : undefined;
    if (!isRecord(error)) return '';
    const { type, code } = error;
    if (
      typeof type === 'string' &&
      typeof code === 'string' &&
      ERROR_TOKEN.test(type) &&
      ERROR_TOKEN.test(code)
    ) {
      return ` (${type}/${code})`;
    }
  } catch {
    return '';
  }
  return '';
}

function buildUrl(
  path: string,
  params: Readonly<Record<string, string>>,
  startingAfter: string | undefined
): string {
  const url = new URL(path, STRIPE_API_BASE);
  url.searchParams.set('limit', String(PAGE_LIMIT));
  for (const [name, value] of Object.entries(params)) url.searchParams.set(name, value);
  if (startingAfter !== undefined) url.searchParams.set('starting_after', startingAfter);
  return url.toString();
}

type AttemptOutcome =
  | { kind: 'ok'; page: StripePage }
  | { kind: 'retry'; error: ExtractError }
  | { kind: 'fatal'; error: ExtractError };

function isRetryableStatus(status: number): boolean {
  return status === 429 || status >= 500;
}

async function attemptOnce(
  o: StripeReadOptions,
  path: string,
  url: string
): Promise<AttemptOutcome> {
  let res: Response;
  let body: string;
  try {
    res = await o.fetchImpl(url, {
      method: 'GET',
      headers: { Authorization: `Bearer ${o.key}`, 'Stripe-Version': STRIPE_API_VERSION },
      redirect: 'error',
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    body = await res.text();
  } catch {
    return { kind: 'retry', error: new ExtractError(`Stripe GET ${path} failed: network`) };
  }
  if (res.ok) {
    return {
      kind: 'ok',
      page: parsePage(parseJson(body, `Stripe ${path} response was not valid JSON`), path),
    };
  }
  const error = new StripeHttpError(path, res.status, errorDetail(body));
  return { kind: isRetryableStatus(res.status) ? 'retry' : 'fatal', error };
}

async function fetchPage(
  o: StripeReadOptions,
  path: string,
  url: string,
  attempt: number
): Promise<StripePage> {
  const outcome = await attemptOnce(o, path, url);
  if (outcome.kind === 'ok') return outcome.page;
  if (outcome.kind === 'fatal' || attempt >= MAX_ATTEMPTS) throw outcome.error;
  await o.sleep(BASE_BACKOFF_MS * 2 ** (attempt - 1));
  return fetchPage(o, path, url, attempt + 1);
}

async function collect(
  o: StripeReadOptions,
  path: string,
  params: Readonly<Record<string, string>>,
  startingAfter: string | undefined,
  items: StripeItem[]
): Promise<StripeItem[]> {
  const page = await fetchPage(o, path, buildUrl(path, params, startingAfter), 1);
  items.push(...page.data);
  if (!page.hasMore) return items;
  const last = page.data.at(-1)?.['id'];
  if (typeof last !== 'string') throw shapeError(path, '$.data');
  return collect(o, path, params, last, items);
}

/** Lists every item at an allowlisted Stripe path. The request method is fixed to GET. */
export async function stripeList(
  o: StripeReadOptions,
  path: string,
  params: Readonly<Record<string, string>>
): Promise<Record<string, unknown>[]> {
  if (!ALLOWED_PATHS.has(path)) throw new ExtractError('Stripe path not allowed');
  return collect(o, path, params, undefined, []);
}
