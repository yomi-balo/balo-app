import type { ProjectBriefParse } from '@balo/db';
import { trackServer, PROJECT_SERVER_EVENTS } from '@balo/analytics/server';
import {
  buildProjectBriefParseCompletedProperties,
  type AiInjectionAnalytics,
} from '@balo/analytics/events';

/**
 * BAL-708 — fires `project_brief_parse_completed` for the terminal write that WON the row's
 * compare-and-set. `markSucceeded` / `markFailed` return `undefined` when the CAS was lost, and a
 * lost CAS counts nothing, so a redelivered job never double-counts.
 *
 * `injection` is what the output scan found; omitted, the event reports none.
 *
 * Its own module (not in `parse.ts`) because the job's test mocks `parse.js` wholesale.
 */
export function trackProjectBriefParseCompleted(
  row: ProjectBriefParse | undefined,
  injection?: AiInjectionAnalytics
): void {
  if (row === undefined) return;
  trackServer(
    PROJECT_SERVER_EVENTS.BRIEF_PARSE_COMPLETED,
    buildProjectBriefParseCompletedProperties(row, injection)
  );
}
