import { afterEach, describe, expect, it, vi } from 'vitest';
import { META_URL, fetchMeta } from './client';
import { ExtractError } from './contract';

const body = { get: [], post: [], types: {}, app_data: {} };

function stub(status = 200, payload: unknown = body): ReturnType<typeof vi.fn> {
  return vi.fn(async () => new Response(JSON.stringify(payload), { status }));
}

function sentHeaders(fn: ReturnType<typeof vi.fn>): Record<string, string> {
  const call = fn.mock.calls[0] as [string, { headers: Record<string, string> }];
  return call[1].headers;
}

describe('fetchMeta', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('sends a bearer token when one is set', async () => {
    const fetchImpl = stub();
    const meta = await fetchMeta({ token: 't', fetchImpl: fetchImpl as unknown as typeof fetch });
    expect(fetchImpl.mock.calls[0]?.[0]).toBe(META_URL);
    expect(sentHeaders(fetchImpl).Authorization).toBe('Bearer t');
    expect(meta).toEqual({ get: [], types: {}, app_data: {} });
  });

  it.each([[''], [undefined]])('sends no Authorization with token %j', async (token) => {
    vi.stubEnv('BUBBLE_API_TOKEN', '');
    const fetchImpl = stub();
    await fetchMeta({ token, fetchImpl: fetchImpl as unknown as typeof fetch });
    expect(sentHeaders(fetchImpl)).not.toHaveProperty('Authorization');
  });

  it('reads the token from the environment by default', async () => {
    vi.stubEnv('BUBBLE_API_TOKEN', 'envtok');
    const fetchImpl = stub();
    await fetchMeta({ fetchImpl: fetchImpl as unknown as typeof fetch });
    expect(sentHeaders(fetchImpl).Authorization).toBe('Bearer envtok');
  });

  it('throws the status only on a non-2xx, never the body', async () => {
    const fetchImpl = stub(500, { error: 'SENTINEL_BODY' });
    await expect(
      fetchMeta({ token: 't', fetchImpl: fetchImpl as unknown as typeof fetch })
    ).rejects.toThrow(/^Bubble meta request failed: HTTP 500$/);
  });

  it('cancels the body of a non-2xx response', async () => {
    const cancel = vi.fn(async () => undefined);
    const fetchImpl = vi.fn(async () => {
      const res = new Response('SENTINEL_BODY', { status: 503 });
      Object.defineProperty(res, 'body', { value: { cancel } });
      return res;
    });
    await expect(
      fetchMeta({ token: 't', fetchImpl: fetchImpl as unknown as typeof fetch })
    ).rejects.toBeInstanceOf(ExtractError);
    expect(cancel).toHaveBeenCalledOnce();
  });

  it('throws an ExtractError for a non-JSON body', async () => {
    const fetchImpl = vi.fn(async () => new Response('nope', { status: 200 }));
    await expect(
      fetchMeta({ token: 't', fetchImpl: fetchImpl as unknown as typeof fetch })
    ).rejects.toBeInstanceOf(ExtractError);
  });

  it('passes redirect: error and a timeout signal', async () => {
    const fetchImpl = stub();
    await fetchMeta({ token: 't', fetchImpl: fetchImpl as unknown as typeof fetch });
    const init = (fetchImpl.mock.calls[0] as [string, RequestInit])[1];
    expect(init.redirect).toBe('error');
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });

  it('keeps a 2xx non-JSON body out of the error', async () => {
    const fetchImpl = vi.fn(
      async () => new Response('<html>SENTINEL_BODY</html>', { status: 200 })
    );
    const run = fetchMeta({ token: 't', fetchImpl: fetchImpl as unknown as typeof fetch });
    await expect(run).rejects.toThrow(/^Bubble meta response was not valid JSON$/);
  });
});
