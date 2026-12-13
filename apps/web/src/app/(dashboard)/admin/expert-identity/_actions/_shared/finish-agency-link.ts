import 'server-only';

import { expertIdentityRepository, type AgencyLanding, type AgencyLandingKind } from '@balo/db';
import { emitExpertProfileReattached } from '@/lib/analytics/expert-identity';
import {
  publishAgencyResolutionNotifications,
  runLinkExpertAgency,
  type LinkResult,
} from '@/lib/expert-agency/link-expert-agency';
import { log } from '@/lib/logging';
import type { CarryLandingDto } from '../../_lib/expert-identity-types';
import { revalidateExpertIdentity } from './after-expert-identity-change';

/** The account that holds the carried profile, as step 2 needs it (DB-sourced). */
export interface AgencyLinkOwner {
  userId: string;
  email: string;
  emailVerified: boolean;
  firstName: string | null;
  lastName: string | null;
}

export interface FinishAgencyLinkInput {
  expertProfileId: string;
  owner: AgencyLinkOwner;
  actorUserId: string;
  /** The departure date step 1 recorded; null when an older audit row lacks it. */
  departedAt: Date | null;
}

export type FinishAgencyLinkResult = { ok: true; landing: CarryLandingDto } | { ok: false };

/** The browser's landing shape: a solo agency is an internal payout entity and is never named. */
function toLandingDto(landing: AgencyLanding): CarryLandingDto {
  if (landing.kind === 'solo') return { kind: 'solo' };
  return { kind: landing.kind, agencyName: landing.agencyName };
}

function emitOutcome(
  result: LinkResult,
  kind: AgencyLandingKind,
  input: FinishAgencyLinkInput
): void {
  if (result.outcome === 'already_linked') return;
  if (input.departedAt === null) {
    log.warn('Carry-over analytics skipped: no departure date on record', {
      expertProfileId: input.expertProfileId,
    });
    return;
  }
  emitExpertProfileReattached({
    departedAt: input.departedAt,
    agencyKind: kind,
    actorUserId: input.actorUserId,
  });
}

/**
 * Carry-over step 2: work out the carried profile's agency from the owner's email
 * (`runLinkExpertAgency`), publish the join / provision notifications, and emit the analytics
 * event with the real outcome. Shared by the carry action and the retry, so both land the same
 * way. A throw is logged and returned as `{ ok: false }`: the profile already moved, and the page
 * offers "Finish setting up" from data.
 */
export async function finishAgencyLink(
  input: FinishAgencyLinkInput
): Promise<FinishAgencyLinkResult> {
  const { owner, expertProfileId, actorUserId } = input;
  try {
    const result = await runLinkExpertAgency({ ...owner, expertProfileId });
    await publishAgencyResolutionNotifications(result, owner.userId);
    const { landing, kind } = await expertIdentityRepository.landingFromLinkResult(result, {
      email: owner.email,
      emailVerified: owner.emailVerified,
    });
    emitOutcome(result, kind, input);
    log.info('Expert agency step finished by staff', {
      expertProfileId,
      actorUserId,
      outcome: result.outcome,
    });
    revalidateExpertIdentity(expertProfileId);
    return { ok: true, landing: toLandingDto(landing) };
  } catch (error) {
    log.error('Expert agency step failed after a staff carry-over', {
      expertProfileId,
      actorUserId,
      error: error instanceof Error ? error.message : String(error),
      stack: error instanceof Error ? error.stack : undefined,
    });
    return { ok: false };
  }
}
