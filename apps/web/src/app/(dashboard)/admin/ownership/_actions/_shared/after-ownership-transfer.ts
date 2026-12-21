import 'server-only';

import { revalidatePath } from 'next/cache';
import type { PartyType } from '@balo/db';
import { CAPABILITIES, roleHasCapability } from '@balo/shared/authz';
import {
  emitPartyOwnerAssigned,
  emitPartyOwnershipTransferred,
} from '@/lib/analytics/party-members';
import { log } from '@/lib/logging';
import { publishNotificationEvent } from '@/lib/notifications/publish';
import { truncatePartyName } from '../../../domains/_actions/_shared/staff-domain-action';

type PostCommitStep = [string, () => void];

/** A name that is missing or blank reads as this in the notification copy. */
export const UNNAMED_PERSON = 'A teammate';

/** What a COMMITTED ownership transfer needs to fan out. Names are already resolved. */
export interface OwnershipChange {
  actorUserId: string;
  partyType: PartyType;
  partyId: string;
  partyName: string;
  auditEventId: string;
  memberCount: number;
  fromUserId: string;
  toUserId: string;
  fromName: string | null;
  toName: string | null;
  targetPreviousRole: string;
}

function publishTransfer(change: OwnershipChange): void {
  publishNotificationEvent('party.ownership_transferred', {
    correlationId: change.auditEventId,
    partyType: change.partyType,
    partyId: change.partyId,
    partyName: truncatePartyName(change.partyName),
    userId: change.toUserId,
    previousOwnerUserId: change.fromUserId,
    newOwnerName: truncatePartyName(change.toName ?? UNNAMED_PERSON),
    previousOwnerName: truncatePartyName(change.fromName ?? UNNAMED_PERSON),
    newOwnerWasAdmin: roleHasCapability(change.targetPreviousRole, CAPABILITIES.MANAGE_MEMBERS),
  }).catch(() => {
    // publishNotificationEvent logs internally
  });
}

function revalidateTransfer(change: OwnershipChange): void {
  revalidatePath(`/admin/ownership/${change.partyType}/${change.partyId}`);
  revalidatePath(change.partyType === 'company' ? '/settings/team' : '/expert/settings');
}

function sideEffectSteps(change: OwnershipChange): PostCommitStep[] {
  return [
    [
      'log',
      () =>
        log.info('Party ownership transferred by staff', {
          partyType: change.partyType,
          partyId: change.partyId,
          auditEventId: change.auditEventId,
          actorUserId: change.actorUserId,
        }),
    ],
    [
      'analytics',
      () => emitPartyOwnershipTransferred(change.partyType, change.memberCount, change.actorUserId),
    ],
    ['publish', () => publishTransfer(change)],
    ['revalidate', () => revalidateTransfer(change)],
  ];
}

function runPostCommitSteps(
  label: string,
  context: Record<string, unknown>,
  steps: readonly PostCommitStep[]
): void {
  for (const [step, run] of steps) {
    try {
      run();
    } catch (error) {
      log.error(label, {
        ...context,
        step,
        error: error instanceof Error ? error.message : String(error),
        stack: error instanceof Error ? error.stack : undefined,
      });
    }
  }
}

/**
 * Everything that follows a COMMITTED staff ownership transfer: business log, analytics,
 * notification, revalidation. Never throws — the swap already happened, so a failure here must not
 * be reported back as "nothing was changed".
 */
export function afterOwnershipTransfer(change: OwnershipChange): void {
  runPostCommitSteps(
    'A post-commit step failed after a staff ownership transfer',
    {
      partyType: change.partyType,
      partyId: change.partyId,
      actorUserId: change.actorUserId,
    },
    sideEffectSteps(change)
  );
}

/** What a COMMITTED staff owner assignment needs to fan out. Names are already resolved. */
export interface OwnerAssignment {
  actorUserId: string;
  partyId: string;
  partyName: string;
  auditEventId: string;
  memberCount: number;
  toUserId: string;
  toName: string | null;
  targetPreviousRole: string;
  downgradedOwnerInviteCount: number;
}

function publishAssignment(change: OwnerAssignment): void {
  publishNotificationEvent('party.owner_assigned', {
    correlationId: change.auditEventId,
    partyType: 'company',
    partyId: change.partyId,
    partyName: truncatePartyName(change.partyName),
    userId: change.toUserId,
    newOwnerName: truncatePartyName(change.toName ?? UNNAMED_PERSON),
    newOwnerWasAdmin: roleHasCapability(change.targetPreviousRole, CAPABILITIES.MANAGE_MEMBERS),
  }).catch(() => {
    // publishNotificationEvent logs internally
  });
}

function assignmentSteps(change: OwnerAssignment): PostCommitStep[] {
  return [
    [
      'log',
      () =>
        log.info('Company owner assigned by staff', {
          partyId: change.partyId,
          auditEventId: change.auditEventId,
          actorUserId: change.actorUserId,
          downgradedOwnerInviteCount: change.downgradedOwnerInviteCount,
        }),
    ],
    ['analytics', () => emitPartyOwnerAssigned(change.memberCount, change.actorUserId)],
    ['publish', () => publishAssignment(change)],
    [
      'revalidate',
      () => {
        revalidatePath(`/admin/ownership/company/${change.partyId}`);
        revalidatePath('/settings/team');
      },
    ],
  ];
}

/**
 * Everything that follows a COMMITTED staff owner assignment: business log, analytics,
 * notification, revalidation. Never throws — the promotion already happened, so a failure here
 * must not be reported back as "nothing was changed".
 */
export function afterOwnerAssignment(change: OwnerAssignment): void {
  runPostCommitSteps(
    'A post-commit step failed after a staff owner assignment',
    { partyId: change.partyId, actorUserId: change.actorUserId },
    assignmentSteps(change)
  );
}
