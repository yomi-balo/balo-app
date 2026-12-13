'use client';

import { useEffect, useRef } from 'react';
import { track, SEARCH_EVENTS } from '@/lib/analytics';

interface ZeroResultsTrackerProps {
  filters: Record<string, unknown>;
}

/**
 * Fires `search_zero_results_viewed` once when the zero-results UI renders. Lives
 * as a client child of the server `SearchEmptyState` so the empty state stays a
 * server component while the event still fires from the browser. Renders nothing.
 */
export function ZeroResultsTracker({ filters }: Readonly<ZeroResultsTrackerProps>): null {
  const fired = useRef(false);

  useEffect(() => {
    if (fired.current) return;
    fired.current = true;
    track(SEARCH_EVENTS.ZERO_RESULTS_VIEWED, { filters });
  }, [filters]);

  return null;
}
