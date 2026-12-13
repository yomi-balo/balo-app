import 'server-only';

import { revalidatePath } from 'next/cache';
import type { PartyType } from '@balo/db';
import { CAPABILITIES, roleHasCapability } from '@balo/shared/authz';
import { emitPartyOwnershipTransferred } from '@/lib/analytics/party-members';
import { log } from '@/lib/logging';
import { publishNotificationEvent } from '@/lib/notifications/publish';
import { truncatePartyName } from '../../../domains/_actions/_shared/staff-domain-action';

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

function sideEffectSteps(change: OwnershipChange): Array<[string, () => void]> {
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

/**
 * Everything that follows a COMMITTED staff ownership transfer: business log, analytics,
 * notification, revalidation. Never throws — the swap already happened, so a failure here must not
 * be reported back as "nothing was changed".
 */
export function afterOwnershipTransfer(change: OwnershipChange): void {
  for (const [step, run] of sideEffectSteps(change)) {
    try {
      run();
    } catch (error) {
      log.error('A post-commit step failed after a staff ownership transfer', {
        partyType: change.partyType,
        partyId: change.partyId,
        step,
        actorUserId: change.actorUserId,
        error: error instanceof Error ? error.message : String(error),
        stack: error instanceof Error ? error.stack : undefined,
      });
    }
  }
}
