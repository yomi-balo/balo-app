import { describe, expect, it, vi } from 'vitest';
import { ExtractError } from './contract';
import { stripeList } from './stripe-read';

type Step = Response | Error;

function scripted(steps: Step[]): {
  fetchImpl: typeof fetch;
  calls: { url: URL; init: RequestInit | undefined }[];
  sleep: ReturnType<typeof vi.fn<(ms: number) => Promise<void>>>;
} {
  const calls: { url: URL; init: RequestInit | undefined }[] = [];
  const queue = [...steps];
  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: new URL(String(input)), init });
    const step = queue.shift();
    if (step === undefined) throw new Error('no scripted response');
    if (step instanceof Error) throw step;
    return step;
  }) as typeof fetch;
  return { fetchImpl, calls, sleep: vi.fn(async () => undefined) };
}

function page(ids: string[], hasMore: boolean, status = 200): Response {
  return new Response(JSON.stringify({ data: ids.map((id) => ({ id })), has_more: hasMore }), {
    status,
  });
}

function options(s: ReturnType<typeof scripted>) {
  return { key: 'rk_test_x', fetchImpl: s.fetchImpl, sleep: s.sleep };
}

const ids = (from: number, n: number): string[] =>
  Array.from({ length: n }, (_, i) => `cus_${from + i}`);

describe('stripeList', () => {
  it('pages with starting_after = last id and limit 100', async () => {
    const s = scripted([page(ids(1, 100), true), page(ids(101, 3), false)]);
    const items = await stripeList(options(s), '/v1/customers', {});
    expect(items).toHaveLength(103);
    expect(s.calls).toHaveLength(2);
    expect(s.calls[0]?.url.searchParams.get('starting_after')).toBeNull();
    expect(s.calls[1]?.url.searchParams.get('starting_after')).toBe('cus_100');
    expect(s.calls[1]?.url.searchParams.get('limit')).toBe('100');
  });

  it('sends a GET with a pinned version, bearer key, no redirects, and the given params', async () => {
    const s = scripted([page([], false)]);
    await stripeList(options(s), '/v1/customers', { 'expand[]': 'data.invoice_credit_balance' });
    const [call] = s.calls;
    expect(call?.init?.method).toBe('GET');
    expect(call?.init?.redirect).toBe('error');
    expect(call?.init?.headers).toEqual({
      Authorization: 'Bearer rk_test_x',
      'Stripe-Version': '2026-06-24.dahlia',
    });
    expect(call?.url.origin).toBe('https://api.stripe.com');
    expect(call?.url.searchParams.get('expand[]')).toBe('data.invoice_credit_balance');
  });

  it('rejects a path outside the allowlist before any fetch', async () => {
    const s = scripted([]);
    await expect(
      stripeList(options(s), '/v1/customers/cus_1/balance_transactions', {})
    ).rejects.toBeInstanceOf(ExtractError);
    expect(s.calls).toHaveLength(0);
  });

  it('retries a 429 with backoff, then succeeds', async () => {
    const s = scripted([new Response('', { status: 429 }), page(['a'], false)]);
    expect(await stripeList(options(s), '/v1/invoices', {})).toHaveLength(1);
    expect(s.sleep.mock.calls.map(([ms]) => ms)).toEqual([1000]);
  });

  it('retries a network error, then succeeds', async () => {
    const s = scripted([new Error('socket'), page(['a'], false)]);
    expect(await stripeList(options(s), '/v1/invoices', {})).toHaveLength(1);
  });

  it('gives up after four 503s', async () => {
    const s = scripted(Array.from({ length: 4 }, () => new Response('', { status: 503 })));
    await expect(stripeList(options(s), '/v1/invoices', {})).rejects.toThrow('HTTP 503');
    expect(s.calls).toHaveLength(4);
    expect(s.sleep.mock.calls.map(([ms]) => ms)).toEqual([1000, 2000, 4000]);
  });

  it('does not retry a 400 and keeps the body out of the message', async () => {
    const body = JSON.stringify({
      error: {
        type: 'invalid_request_error',
        code: 'resource_missing',
        message: 'SENTINEL@x.test',
      },
    });
    const s = scripted([new Response(body, { status: 400 })]);
    const error = await stripeList(options(s), '/v1/invoices', {}).catch(
      (error_: unknown) => error_
    );
    expect(String((error as Error).message)).toContain(
      'HTTP 400 (invalid_request_error/resource_missing)'
    );
    expect(String((error as Error).message)).not.toContain('SENTINEL');
    expect(s.calls).toHaveLength(1);
  });

  it('omits an error type or code that is not a plain token', async () => {
    const body = JSON.stringify({ error: { type: 'a@b.test', code: 'x' } });
    const s = scripted([new Response(body, { status: 400 })]);
    await expect(stripeList(options(s), '/v1/invoices', {})).rejects.toThrow(
      /^Stripe GET \/v1\/invoices failed: HTTP 400$/
    );
  });

  it('rejects has_more with empty data rather than looping', async () => {
    const s = scripted([page([], true)]);
    await expect(stripeList(options(s), '/v1/customers', {})).rejects.toBeInstanceOf(ExtractError);
    expect(s.calls).toHaveLength(1);
  });

  it.each([
    ['not json', new Response('nope', { status: 200 })],
    ['not an object', new Response('[]', { status: 200 })],
    ['data not an array', new Response('{"data":1,"has_more":false}', { status: 200 })],
    ['has_more missing', new Response('{"data":[]}', { status: 200 })],
    ['item without id', new Response('{"data":[{}],"has_more":false}', { status: 200 })],
  ])('rejects a malformed envelope: %s', async (_name, response) => {
    const s = scripted([response]);
    await expect(stripeList(options(s), '/v1/customers', {})).rejects.toBeInstanceOf(ExtractError);
  });
});
