import { describe, expect, it, vi } from 'vitest';
import {
  BubbleHttpError,
  MAX_ATTEMPTS,
  buildPageUrl,
  createDataClient,
  parsePage,
} from './data-client';

const WINDOW = {
  from: new Date('2021-01-01T00:00:00.000Z'),
  to: new Date('2022-01-01T00:00:00.000Z'),
};
const EMPTY_PAGE = { response: { results: [], count: 0, remaining: 0 } };

function ok(body: unknown = EMPTY_PAGE): Response {
  return new Response(JSON.stringify(body), { status: 200 });
}

function client(
  fetchImpl: typeof fetch,
  sleep = vi.fn<(ms: number) => Promise<void>>(async () => undefined)
) {
  return { api: createDataClient({ token: 'tok', fetchImpl, sleep }), sleep };
}

describe('buildPageUrl', () => {
  it('encodes the type key and sends the paging and window parameters', () => {
    const key = "📄project:t&cs/it's 🙂";
    const url = new URL(buildPageUrl(key, WINDOW, 200));
    expect(url.pathname).toBe(`/api/1.1/obj/${encodeURIComponent(key)}`);
    expect(decodeURIComponent(url.pathname.split('/obj/')[1] ?? '')).toBe(key);
    expect(url.searchParams.get('limit')).toBe('100');
    expect(url.searchParams.get('cursor')).toBe('200');
    expect(url.searchParams.get('sort_field')).toBe('Created Date');
    expect(url.searchParams.get('descending')).toBe('false');
    expect(JSON.parse(url.searchParams.get('constraints') ?? '[]')).toEqual([
      { key: 'Created Date', constraint_type: 'less than', value: '2022-01-01T00:00:00.000Z' },
      { key: 'Created Date', constraint_type: 'greater than', value: '2020-12-31T23:59:59.999Z' },
    ]);
  });

  it('encodes spaces as %20 and never as +, and the key slash as %2F', () => {
    const raw = buildPageUrl('a/b', WINDOW, 0);
    const query = raw.slice(raw.indexOf('?'));
    expect(query).toContain('sort_field=Created%20Date');
    expect(query).toContain('constraints=%5B%7B%22key%22%3A%22Created%20Date%22');
    expect(query).not.toContain('+');
    expect(raw).toContain('/obj/a%2Fb?');
  });

  it('omits the lower bound for an unbounded window', () => {
    const url = new URL(buildPageUrl('user', { from: null, to: WINDOW.to }, 0));
    expect(JSON.parse(url.searchParams.get('constraints') ?? '[]')).toEqual([
      { key: 'Created Date', constraint_type: 'less than', value: '2022-01-01T00:00:00.000Z' },
    ]);
  });
});

describe('parsePage', () => {
  it('narrows a valid page', () => {
    const row = { _id: 'a', 'Created Date': '2021-01-01T00:00:00.000Z', extra: 1 };
    expect(parsePage({ response: { results: [row], count: 1, remaining: 4 } })).toEqual({
      results: [row],
      count: 1,
      remaining: 4,
    });
  });

  it.each([
    ['a non-object body', 'nope', '$'],
    ['a missing response', {}, '$.response'],
    [
      'non-array results',
      { response: { results: {}, count: 0, remaining: 0 } },
      '$.response.results',
    ],
    ['a bad count', { response: { results: [], count: 'x', remaining: 0 } }, '$.response.count'],
    [
      'a negative remaining',
      { response: { results: [], count: 0, remaining: -1 } },
      '$.response.remaining',
    ],
    ['a result without _id', { response: { results: [{}], count: 1, remaining: 0 } }, '_id'],
    [
      'an unparseable Created Date',
      { response: { results: [{ _id: 'a', 'Created Date': 'SECRET' }], count: 1, remaining: 0 } },
      'Created Date',
    ],
    [
      'a non-string Modified Date',
      {
        response: {
          results: [{ _id: 'a', 'Created Date': '2021-01-01T00:00:00.000Z', 'Modified Date': 5 }],
          count: 1,
          remaining: 0,
        },
      },
      'Modified Date',
    ],
    [
      'an unparseable Modified Date',
      {
        response: {
          results: [
            { _id: 'a', 'Created Date': '2021-01-01T00:00:00.000Z', 'Modified Date': 'SECRET' },
          ],
          count: 1,
          remaining: 0,
        },
      },
      '$.response.results[0]["Modified Date"]',
    ],
  ])('rejects %s naming the path and never the value', (_label, body, path) => {
    expect.assertions(2);
    try {
      parsePage(body);
    } catch (error) {
      const message = (error as Error).message;
      expect(message).toContain(path);
      expect(message).not.toContain('SECRET');
    }
  });
});

describe('createDataClient', () => {
  it('sends the bearer token and refuses redirects', async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => ok());
    const { api } = client(fetchImpl);
    await api.fetchPage('user', WINDOW, 0);
    const init = fetchImpl.mock.calls[0]?.[1];
    expect(new Headers(init?.headers).get('Authorization')).toBe('Bearer tok');
    expect(init?.redirect).toBe('error');
    expect(init?.signal).toBeInstanceOf(AbortSignal);
  });

  it('honours Retry-After on a 429 and then succeeds', async () => {
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response('', { status: 429, headers: { 'Retry-After': '3' } }))
      .mockResolvedValueOnce(ok());
    const { api, sleep } = client(fetchImpl);
    await api.fetchPage('user', WINDOW, 0);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(sleep).toHaveBeenCalledExactlyOnceWith(3000);
  });

  it('caps Retry-After at 60 seconds', async () => {
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response('', { status: 429, headers: { 'Retry-After': '900' } }))
      .mockResolvedValueOnce(ok());
    const { api, sleep } = client(fetchImpl);
    await api.fetchPage('user', WINDOW, 0);
    expect(sleep).toHaveBeenCalledExactlyOnceWith(60_000);
  });

  it('backs off exponentially without Retry-After and gives up after six attempts', async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => new Response('SECRET body', { status: 503 }));
    const { api, sleep } = client(fetchImpl);
    const failure = await api.fetchPage('user', WINDOW, 0).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(BubbleHttpError);
    expect((failure as BubbleHttpError).status).toBe(503);
    expect((failure as BubbleHttpError).message).toBe('Bubble data request failed: HTTP 503');
    expect(fetchImpl).toHaveBeenCalledTimes(MAX_ATTEMPTS);
    expect(sleep.mock.calls.map(([ms]) => ms)).toEqual([1000, 2000, 4000, 8000, 16_000]);
  });

  it('retries a thrown fetch error', async () => {
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockRejectedValueOnce(new TypeError('SECRET socket'))
      .mockResolvedValueOnce(ok());
    const { api } = client(fetchImpl);
    await api.fetchPage('user', WINDOW, 0);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it('reports a persistent network failure without the underlying message', async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockRejectedValue(new TypeError('SECRET socket'));
    const { api } = client(fetchImpl);
    await expect(api.fetchPage('user', WINDOW, 0)).rejects.toThrow(
      'Bubble data request failed: network'
    );
    expect(fetchImpl).toHaveBeenCalledTimes(MAX_ATTEMPTS);
  });

  it('does not retry a 400', async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => new Response('', { status: 400 }));
    const { api, sleep } = client(fetchImpl);
    await expect(api.fetchPage('user', WINDOW, 0)).rejects.toBeInstanceOf(BubbleHttpError);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(sleep).not.toHaveBeenCalled();
  });

  it.each([[500], [400]])('cancels the body of every %i response', async (status) => {
    const cancel = vi.fn(async () => undefined);
    const fetchImpl = vi.fn<typeof fetch>(async () => {
      const res = new Response('SECRET', { status });
      Object.defineProperty(res, 'body', { value: { cancel } });
      return res;
    });
    const { api } = client(fetchImpl);
    await expect(api.fetchPage('user', WINDOW, 0)).rejects.toBeInstanceOf(BubbleHttpError);
    expect(cancel).toHaveBeenCalledTimes(fetchImpl.mock.calls.length);
    expect(cancel.mock.calls.length).toBeGreaterThan(0);
  });

  it('ignores a body that cannot be cancelled', async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => {
      const res = new Response('', { status: 400 });
      Object.defineProperty(res, 'body', {
        value: {
          cancel: async () => {
            throw new Error('locked');
          },
        },
      });
      return res;
    });
    const { api } = client(fetchImpl);
    await expect(api.fetchPage('user', WINDOW, 0)).rejects.toBeInstanceOf(BubbleHttpError);
  });

  it('rejects a body that is not JSON without echoing it', async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => new Response('SECRET', { status: 200 }));
    const { api } = client(fetchImpl);
    const failure = await api.fetchPage('user', WINDOW, 0).catch((error: unknown) => error);
    expect((failure as Error).message).toBe('Bubble data response was not valid JSON');
  });

  it('keeps at most two requests in flight', async () => {
    let active = 0;
    let peak = 0;
    const fetchImpl = vi.fn<typeof fetch>(async () => {
      active += 1;
      peak = Math.max(peak, active);
      await new Promise((resolve) => setTimeout(resolve, 5));
      active -= 1;
      return ok();
    });
    const { api } = client(fetchImpl);
    await Promise.all(Array.from({ length: 6 }, () => api.fetchPage('user', WINDOW, 0)));
    expect(fetchImpl).toHaveBeenCalledTimes(6);
    expect(peak).toBe(2);
  });

  it('releases its slot before sleeping between attempts', async () => {
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response('', { status: 503 }))
      .mockImplementation(async () => ok());
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const sleep = vi.fn<(ms: number) => Promise<void>>(() => gate);
    const api = createDataClient({ token: 'tok', fetchImpl, sleep });
    const sleeping = api.fetchPage('user', WINDOW, 0);
    await api.fetchPage('user', WINDOW, 0);
    await api.fetchPage('user', WINDOW, 0);
    release();
    await sleeping;
    expect(fetchImpl).toHaveBeenCalledTimes(4);
  });
});
