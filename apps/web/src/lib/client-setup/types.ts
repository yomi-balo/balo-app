import type { z } from 'zod';
import type { projectRequestInputSchema } from '@/lib/project-request/actions/schemas';
import type { ClientSetupDomainCheck } from './classify-domain';

/** Raw (pre-validation) brief, as the panel sends it. */
export type RawProjectRequestInput = z.input<typeof projectRequestInputSchema>;

export type CheckClientDomainResult =
  | { ok: true; check: ClientSetupDomainCheck }
  | { ok: false; reason: 'invalid_email' | 'denied' | 'failed' };

export interface SubmitRaisedRequestResult {
  success: boolean;
  projectRequestId?: string;
  error?: string;
  /**
   * `true` when the refusal tells staff to check the email again: the client resets its domain
   * check so the same address re-runs it instead of staying on the stale answer.
   */
  recheck?: boolean;
}
