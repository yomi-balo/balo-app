import 'server-only';

import { log } from '@/lib/logging';
import {
  SAVE_FAILED_ERROR,
  INVALID_REQUEST,
} from '../../../domains/_actions/_shared/staff-domain-action';
import type { ExpertIdentityActionFailure } from '../../_lib/expert-identity-types';
import { STALE_PROFILE_ERROR } from '../../_lib/expert-identity-view';

export const invalidRequest = (): ExpertIdentityActionFailure => ({
  success: false,
  error: INVALID_REQUEST,
});

export const staleFailure = (): ExpertIdentityActionFailure => ({
  success: false,
  error: STALE_PROFILE_ERROR,
  code: 'stale',
});

export const deniedFailure = (error: string): ExpertIdentityActionFailure => ({
  success: false,
  error,
  code: 'denied',
});

/** Logs the caught error at the action boundary and returns the generic "nothing changed" copy. */
export function saveFailed(
  message: string,
  context: Record<string, unknown>,
  error: unknown
): ExpertIdentityActionFailure {
  log.error(message, {
    ...context,
    error: error instanceof Error ? error.message : String(error),
    stack: error instanceof Error ? error.stack : undefined,
  });
  return { success: false, error: SAVE_FAILED_ERROR };
}
