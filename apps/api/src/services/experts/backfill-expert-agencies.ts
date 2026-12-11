/**
 * backfill-expert-agencies (BAL-688 / ADR-1034) — the core of the one-off script that gives every
 * expert profile without an agency one, then moves any payout details the profile entered before
 * agencies owned them onto it, and stamps its engagement-less payout records with that agency.
 *
 * It resolves and links exactly as the application wizard does (`expertAgencyLinkRepository`),
 * but it is NOT the wizard path: it never publishes the join or provision notices. The affected
 * experts did nothing, so telling their new agency's admins would be noise, and a backfill that
 * mails people is not one an operator can safely dry-run and re-run.
 *
 * Dry-run by default: a dry run reads and resolves, and calls no writer.
 */
import {
  expertAgencyLinkRepository,
  expertPayoutRecordsRepository,
  payoutsRepository,
  type AdoptLegacyPayoutDetailsOutcome,
  type ExpertAgencyLinkOutcome,
  type ExpertAgencyResolution,
  type ProfileMissingAgency,
} from '@balo/db';
import { createLogger } from '@balo/shared/logging';
import { mapWithConcurrency } from '../../lib/map-with-concurrency.js';

const log = createLogger('backfill-expert-agencies');

/** Application statuses whose profile is, or is about to be, a working expert. */
export const BACKFILL_STATUSES = ['submitted', 'under_review', 'approved'] as const;

export type BackfillRow = {
  expertProfileId: string;
  userId: string;
  applicationStatus: ProfileMissingAgency['applicationStatus'];
} & (
  | { mode: 'dry_run'; resolution: ExpertAgencyResolution['kind'] }
  | {
      mode: 'applied';
      outcome: ExpertAgencyLinkOutcome;
      agencyId: string;
      payoutDetails: AdoptLegacyPayoutDetailsOutcome;
      payoutRecordsStamped: number;
    }
  | { mode: 'failed'; error: string }
);

async function backfillOne(profile: ProfileMissingAgency, apply: boolean): Promise<BackfillRow> {
  const base = {
    expertProfileId: profile.expertProfileId,
    userId: profile.userId,
    applicationStatus: profile.applicationStatus,
  };

  try {
    if (!apply) {
      const resolution = await expertAgencyLinkRepository.resolve(
        profile.email,
        profile.emailVerified
      );
      return { ...base, mode: 'dry_run', resolution: resolution.kind };
    }

    const linked = await expertAgencyLinkRepository.link({
      userId: profile.userId,
      email: profile.email,
      emailVerified: profile.emailVerified,
      firstName: profile.firstName,
      lastName: profile.lastName,
      expertProfileId: profile.expertProfileId,
    });
    const payoutDetails = await payoutsRepository.adoptLegacyProfileDetails(
      profile.expertProfileId
    );
    const payoutRecordsStamped = await expertPayoutRecordsRepository.stampPayeeFromProfile(
      profile.expertProfileId
    );
    return {
      ...base,
      mode: 'applied',
      outcome: linked.outcome,
      agencyId: linked.agencyId,
      payoutDetails,
      payoutRecordsStamped,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    log.error(
      {
        expertProfileId: profile.expertProfileId,
        error: message,
        stack: error instanceof Error ? error.stack : undefined,
      },
      'Expert agency backfill failed for a profile — continuing with the rest'
    );
    return { ...base, mode: 'failed', error: message };
  }
}

/**
 * Backfills every profile in {@link BACKFILL_STATUSES} that has no agency, one at a time and in
 * order: a later profile on the same email domain must see the agency an earlier one provisioned
 * and join it, not provision a second. One profile's failure is reported and the rest continue.
 */
export async function runExpertAgencyBackfill({
  apply,
}: {
  apply: boolean;
}): Promise<BackfillRow[]> {
  const profiles = await expertAgencyLinkRepository.listProfilesMissingAgency(BACKFILL_STATUSES);

  // Limit 1 on purpose: each profile's link reads the agencies the previous one created.
  return mapWithConcurrency(profiles, 1, (profile) => backfillOne(profile, apply));
}
