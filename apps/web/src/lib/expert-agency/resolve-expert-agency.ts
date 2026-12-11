import 'server-only';

import { expertAgencyLinkRepository } from '@balo/db';
import type { ResolveExpertAgencyResult } from './types';

export type { ResolveExpertAgencyResult } from './types';

/**
 * BAL-356 / ADR-1034 — the read-only expert→agency resolver, shared by the read Server Action
 * (`resolveExpertAgencyAction`, advisory display) and the authoritative write orchestrator
 * (`runLinkExpertAgency`, which re-resolves so the outcome is never trusted from the client).
 * It performs no writes.
 *
 * The decision tree lives in `expertAgencyLinkRepository.resolve` (BAL-688 moved it into
 * `@balo/db` so the one-off API backfill script resolves an agency the same way). Its result is
 * structurally the client-safe `ResolveExpertAgencyResult`.
 */
export async function resolveExpertAgency(
  email: string,
  emailVerified: boolean
): Promise<ResolveExpertAgencyResult> {
  return expertAgencyLinkRepository.resolve(email, emailVerified);
}
