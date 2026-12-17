import 'server-only';
import { getCurrentUser } from '@/lib/auth/session';
import { log } from '@/lib/logging';

/**
 * BAL-582 §4 — same session-read-fails-open contract as `(marketing)/layout.tsx`: an anonymous
 * visitor and a session-read failure are indistinguishable here, and both must resolve to
 * `false` (the signed-out hero) rather than escape the page. `await` stays inside the `try`
 * (S4822) so a rejection from `getCurrentUser()` itself is caught, not just a bad projection.
 *
 * BAL-715 — shared by `/` and `/v3`, which both resolve it in parallel with `loadHomeData()`.
 */
export async function resolveIsLoggedIn(): Promise<boolean> {
  try {
    return (await getCurrentUser()) !== null;
  } catch (error) {
    log.warn('Marketing home session read failed; rendering the signed-out hero', {
      error: error instanceof Error ? error.message : String(error),
    });
    return false;
  }
}
