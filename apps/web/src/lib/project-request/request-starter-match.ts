import 'server-only';

import type { SessionUser } from '@/lib/auth/session';
import { internalApiFetch } from '@/lib/api/internal-api';
import { runAfterResponse } from '@/lib/after-response';
import { hasPlatformCapability, PLATFORM_CAPABILITIES } from '@/lib/authz/platform';
import { log } from '@/lib/logging';

/**
 * Ask the API to run the starter-matching job for a submitted request. Deferred with `after()` so
 * it adds no latency to the submit, and it NEVER throws: a failed enqueue must not fail a request
 * that is already saved (the request just goes unmatched). The route body is the request id only;
 * the job re-reads everything else.
 */
export function queueRequestStarterMatch(projectRequestId: string): void {
  try {
    runAfterResponse('request starter match', async () => {
      try {
        await internalApiFetch<{ enqueued: boolean }>(
          '/request-starters/match',
          { method: 'POST', body: JSON.stringify({ projectRequestId }) },
          'request-starter-match'
        );
      } catch (error) {
        warnEnqueueFailed(projectRequestId, error);
      }
    });
  } catch (error) {
    warnEnqueueFailed(projectRequestId, error);
  }
}

function warnEnqueueFailed(projectRequestId: string, error: unknown): void {
  log.warn('Request starter match enqueue failed', {
    projectRequestId,
    error: error instanceof Error ? error.message : String(error),
  });
}

/**
 * The client-submit entry point. Balo staff submitting for themselves (a test or a demo) would
 * teach the starters nothing, so they are skipped; the raised-for-a-client path always enqueues
 * through `queueRequestStarterMatch`.
 *
 * ⚠ This CLASSIFIES, it does not authorize. It reads the session's capability, which can be stale
 * by up to the cookie's life; the worst outcome of a stale read is one request matched or not
 * matched, so no live re-read is needed. Under impersonation `user` is the client being
 * impersonated, so that request counts.
 */
export function queueRequestStarterMatchForClientSubmit(
  user: SessionUser,
  projectRequestId: string
): void {
  try {
    if (hasPlatformCapability(user, PLATFORM_CAPABILITIES.VIEW_PLATFORM_ADMIN)) return;
  } catch (error) {
    warnEnqueueFailed(projectRequestId, error);
    return;
  }
  queueRequestStarterMatch(projectRequestId);
}
