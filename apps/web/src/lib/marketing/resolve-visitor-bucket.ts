import 'server-only';
import { headers } from 'next/headers';
import {
  HOME_DEFAULT_BUCKET,
  VISITOR_COUNTRY_HEADER,
  homeBucketForCountry,
  type HomeBucket,
} from '@balo/shared/marketing';
import { log } from '@/lib/logging';

/**
 * The country bucket of the current visitor, for the DYNAMIC marketing home (`/`, signed-in or
 * with a stale cookie). Reads the Vercel country header; an absent or unrecognised country is the
 * default bucket, which puts nobody first.
 *
 * ⚠ DYNAMIC ROUTES ONLY. `headers()` opts a route out of static rendering, and the static
 * anonymous home (`/anon/[bucket]`) is `dynamic = 'error'`, so it must never call this. It gets
 * its bucket from the URL segment the middleware rewrite sets.
 *
 * Fails open like `resolveIsLoggedIn`: a header read that throws is logged and costs only the
 * country ordering, never the page.
 */
export async function resolveVisitorBucket(): Promise<HomeBucket> {
  try {
    const requestHeaders = await headers();
    return homeBucketForCountry(requestHeaders.get(VISITOR_COUNTRY_HEADER));
  } catch (error) {
    log.warn('Marketing home country read failed; picking experts without a country', {
      error: error instanceof Error ? error.message : String(error),
    });
    return HOME_DEFAULT_BUCKET;
  }
}
