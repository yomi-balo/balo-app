import 'server-only';

import { expertSearchabilityRepository } from '@balo/db';
import {
  deriveBookableSteps,
  deriveExpertChecklist,
  type BookableStepKey,
  type BookableStepsStatus,
} from '@balo/shared/experts';
import { HELD_REASON, bookableSendBlockReason } from '@/lib/expert/bookable-steps';
import { log } from '@/lib/logging';

export interface EoiBookableRefusal {
  /** The first-failing reason, worded for the viewer. */
  readonly reason: string;
  readonly missing: readonly BookableStepKey[];
  readonly blockedBeyondSteps: BookableStepsStatus['blockedBeyondSteps'];
}

/**
 * BAL-706 — refuses an EOI while the relationship's expert is not bookable, using the live
 * derivation (never the stored `expert_profiles.bookable`, which an in-place phone verify does
 * not update). `expertProfileId` is derived server-side from the viewer's lens, so the unscoped
 * read is safe. A profile that can no longer be read is treated as held. Returns `null` when the
 * expert is bookable and the EOI may proceed.
 *
 * Named apart from `assertRelationshipBookable`, which means "the relationship is live".
 */
export async function resolveEoiBookableRefusal(
  expertProfileId: string,
  firstPerson: boolean
): Promise<EoiBookableRefusal | null> {
  const snapshot = await expertSearchabilityRepository.loadInputs(expertProfileId);
  if (!snapshot) {
    log.warn('EOI bookable gate: expert profile not found', { expertProfileId });
    return {
      reason: HELD_REASON[firstPerson ? 'first' : 'third'],
      missing: [],
      blockedBeyondSteps: 'held',
    };
  }

  const derivation = deriveExpertChecklist(snapshot.inputs);
  const status = deriveBookableSteps(derivation);
  const reason = bookableSendBlockReason(status, firstPerson);
  if (reason === null) return null;

  return { reason, missing: status.missing, blockedBeyondSteps: status.blockedBeyondSteps };
}
