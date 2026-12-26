'use client';

import { useEffect, useState } from 'react';
import * as Sentry from '@sentry/nextjs';
import { getDescribeStartersAction } from '@/lib/project-request/actions/get-describe-starters';
import {
  FALLBACK_DESCRIBE_STARTERS,
  type DescribeStarter,
} from '@/lib/project-request/describe-starters';

export interface UseDescribeStartersResult {
  status: 'loading' | 'ready';
  starters: readonly DescribeStarter[];
}

/**
 * How long one fetch is shared. Long enough that reopening the panel doesn't re-hit the action or
 * flash the loading tiles, short enough that a tab left open past midnight Sydney (a pin changing
 * over) or across a staff edit picks the change up.
 */
const CACHE_TTL_MS = 5 * 60 * 1000;

let cached: Promise<readonly DescribeStarter[]> | null = null;
let cachedAt = 0;

function fetchStarters(): Promise<readonly DescribeStarter[]> {
  if (cached !== null && Date.now() - cachedAt > CACHE_TTL_MS) cached = null;
  if (cached === null) cachedAt = Date.now();
  cached ??= getDescribeStartersAction()
    .then((result) => result.starters)
    .catch((): readonly DescribeStarter[] => {
      cached = null;
      return FALLBACK_DESCRIBE_STARTERS;
    });
  return cached;
}

/** Test seam: forget the cached fetch. */
export function resetDescribeStartersCache(): void {
  cached = null;
  cachedAt = 0;
}

/**
 * The starters for the Describe step: `loading` until the action settles, then `ready` with the
 * live starters, or the seed four when the action rejects.
 */
export function useDescribeStarters(): UseDescribeStartersResult {
  const [state, setState] = useState<UseDescribeStartersResult>({
    status: 'loading',
    starters: FALLBACK_DESCRIBE_STARTERS,
  });

  useEffect(() => {
    let cancelled = false;
    fetchStarters()
      .then((starters) => {
        if (!cancelled) setState({ status: 'ready', starters });
      })
      .catch((error: unknown) => Sentry.captureException(error));
    return () => {
      cancelled = true;
    };
  }, []);

  return state;
}
