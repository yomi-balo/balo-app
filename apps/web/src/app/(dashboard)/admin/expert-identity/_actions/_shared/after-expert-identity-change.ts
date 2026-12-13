import 'server-only';

import { revalidatePath } from 'next/cache';
import { emitAgencyMembershipRestored } from '@/lib/analytics/expert-identity';
import { log } from '@/lib/logging';
import { publishNotificationEvent } from '@/lib/notifications/publish';
import { truncatePartyName } from '../../../domains/_actions/_shared/staff-domain-action';

/** A name that is missing or blank reads as this in the notification copy. */
export const UNNAMED_PERSON = 'A teammate';

/** What a COMMITTED carry-over (step 1) needs to fan out. */
export interface ReattachChange {
  actorUserId: string;
  expertProfileId: string;
  /** The `expert_profile.reattached` audit row: the notification correlation id. */
  auditEventId: string;
  /** The new account. */
  toUserId: string;
}

/** What a COMMITTED Put back needs to fan out. */
export interface RestoreChange {
  actorUserId: string;
  expertProfileId: string;
  auditEventId: string;
  agencyId: string;
  agencyName: string;
  /** The restored person. */
  userId: string;
  memberName: string | null;
  /** Whether the restored profile is approved, so the notification can say what happens next. */
  approved: boolean;
  departedAt: Date;
}

/** Refreshes the page, and Lookup (whose "Dormant profile" link depends on the same state). */
export function revalidateExpertIdentity(expertProfileId: string): void {
  revalidatePath(`/admin/expert-identity/${expertProfileId}`);
  revalidatePath('/admin/lookup');
}

type Step = [name: string, run: () => void];

function runSteps(context: Record<string, unknown>, steps: Step[], message: string): void {
  for (const [step, run] of steps) {
    try {
      run();
    } catch (error) {
      log.error(message, {
        ...context,
        step,
        error: error instanceof Error ? error.message : String(error),
        stack: error instanceof Error ? error.stack : undefined,
      });
    }
  }
}

/**
 * Everything that follows a COMMITTED carry-over step 1: business log, notification,
 * revalidation. The analytics event waits for step 2 (it names the real landing). Never throws:
 * the profile already moved, so a failure here must not be reported as "nothing was changed".
 */
export function afterReattach(change: ReattachChange): void {
  runSteps(
    { expertProfileId: change.expertProfileId, actorUserId: change.actorUserId },
    [
      [
        'log',
        () =>
          log.info('Expert profile reattached by staff', {
            expertProfileId: change.expertProfileId,
            auditEventId: change.auditEventId,
            actorUserId: change.actorUserId,
          }),
      ],
      [
        'publish',
        () => {
          publishNotificationEvent('expert.profile_reattached', {
            correlationId: change.auditEventId,
            userId: change.toUserId,
            expertProfileId: change.expertProfileId,
          }).catch(() => {
            // publishNotificationEvent logs internally
          });
        },
      ],
      ['revalidate', () => revalidateExpertIdentity(change.expertProfileId)],
    ],
    'A post-commit step failed after a staff carry-over'
  );
}

/** Everything that follows a COMMITTED Put back: log, analytics, notification, revalidation. Never throws. */
export function afterRestore(change: RestoreChange): void {
  runSteps(
    { expertProfileId: change.expertProfileId, actorUserId: change.actorUserId },
    [
      [
        'log',
        () =>
          log.info('Agency membership restored by staff', {
            expertProfileId: change.expertProfileId,
            auditEventId: change.auditEventId,
            actorUserId: change.actorUserId,
          }),
      ],
      [
        'analytics',
        () =>
          emitAgencyMembershipRestored({
            departedAt: change.departedAt,
            actorUserId: change.actorUserId,
          }),
      ],
      [
        'publish',
        () => {
          publishNotificationEvent('party.member_restored', {
            correlationId: change.auditEventId,
            partyType: 'agency',
            partyId: change.agencyId,
            partyName: truncatePartyName(change.agencyName),
            userId: change.userId,
            memberName: truncatePartyName(change.memberName ?? UNNAMED_PERSON),
            approved: change.approved,
          }).catch(() => {
            // publishNotificationEvent logs internally
          });
        },
      ],
      ['revalidate', () => revalidateExpertIdentity(change.expertProfileId)],
    ],
    'A post-commit step failed after a staff Put back'
  );
}
