import { ExtractError } from './contract';
import { parseJson, parseMeta, type BubbleMeta } from './meta';

export const META_URL = 'https://balo.expert/api/1.1/meta';

const META_TIMEOUT_MS = 30_000;

interface FetchMetaOptions {
  token?: string;
  fetchImpl?: typeof fetch;
}

/** The /meta endpoint is public; the bearer token is sent only when one is set. */
export async function fetchMeta(opts: FetchMetaOptions = {}): Promise<BubbleMeta> {
  const token = opts.token ?? process.env.BUBBLE_API_TOKEN;
  const doFetch = opts.fetchImpl ?? fetch;
  const headers: Record<string, string> = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await doFetch(META_URL, {
    headers,
    redirect: 'error',
    signal: AbortSignal.timeout(META_TIMEOUT_MS),
  });
  if (!res.ok) {
    await res.body?.cancel().catch(() => undefined);
    throw new ExtractError(`Bubble meta request failed: HTTP ${res.status}`);
  }
  return parseMeta(parseJson(await res.text(), 'Bubble meta response was not valid JSON'));
}
