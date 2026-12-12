'use server';

import 'server-only';

import { z } from 'zod';
import {
  partyMembershipsRepository,
  projectRequestsRepository,
  usersRepository,
  type EndCompanyMembershipResult,
} from '@balo/db';
import { requireOnboardedUser } from '@/lib/auth/session';
import { isImpersonatedSession } from '@/lib/auth/impersonation';
import { log } from '@/lib/logging';
import { publishNotificationEvent } from '@/lib/notifications/publish';
import { emitMemberRemoved } from '@/lib/analytics/party-members';
import { countUpcomingBookingsByBooker } from '@/lib/team-members/upcoming-bookings';
import { OWNER_ROLE_ERROR, REMOVE_FAILED_ERROR, STALE_ERROR } from './member-action-errors';
import { displayNameOf, gateMemberRemoval, removalRefusalError } from './member-removal-shared';
import { partyNameOf, revalidateTeamSurface } from './party-scope';

export type RemoveCompanyMemberResult =
  | { success: true; removed: boolean }
  | { success: false; error: string };

const inputSchema = z.object({
  companyId: z.uuid(),
  userId: z.uuid(),
});

const IMPERSONATION_ERROR =
  'Removing a team member is not available while viewing as someone else.';

function fail(error: string): RemoveCompanyMemberResult {
  return { success: false, error };
}

type Removed = Extract<EndCompanyMembershipResult, { outcome: 'removed' }>;

interface RemovedContext {
  companyId: string;
  targetUserId: string;
  actorUserId: string;
  removed: Removed;
}

async function publishRemovalNotification(ctx: RemovedContext): Promise<void> {
  const { companyId, targetUserId, actorUserId, removed } = ctx;
  try {
    const [partyName, names] = await Promise.all([
      partyNameOf('company', companyId),
      usersRepository.findNamesByIds([targetUserId, actorUserId]),
    ]);
    const [removedName, actorName] = await Promise.all([
      displayNameOf(targetUserId, names, { emailFallback: true }),
      displayNameOf(actorUserId, names, { emailFallback: false }),
    ]);

    await publishNotificationEvent('party.member_removed', {
      correlationId: removed.auditEventId,
      partyType: 'company',
      partyId: companyId,
      partyName: partyName ?? 'your team',
      userId: targetUserId,
      actorUserId,
      removedName,
      actorName,
    });
  } catch (error) {
    log.warn('Member removal notification failed', {
      companyId,
      targetUserId,
      error: error instanceof Error ? error.message : String(error),
    });
  }
}

async function trackRemoval(ctx: RemovedContext): Promise<void> {
  const { companyId, targetUserId, actorUserId, removed } = ctx;
  try {
    const [openRequestCount, upcomingByBooker] = await Promise.all([
      projectRequestsRepository.countOpenCreatedBy({
        companyId,
        createdByUserId: targetUserId,
      }),
      countUpcomingBookingsByBooker(companyId),
    ]);
    emitMemberRemoved({
      partyType: 'company',
      role: removed.removedRole,
      joinMethod: removed.joinMethod,
      openRequestCount,
      upcomingConsultationCount: upcomingByBooker.get(targetUserId) ?? 0,
      actorUserId,
    });
  } catch (error) {
    log.warn('Member removal analytics failed', {
      companyId,
      targetUserId,
      error: error instanceof Error ? error.message : String(error),
    });
  }
}

/**
 * Everything that runs AFTER the removal transaction committed: the notification and the
 * analytics event, independently — a failure in one never drops the other. Each is logged and
 * swallowed; the membership already ended, so the action must still report success.
 */
async function runPostCommitEffects(ctx: RemovedContext): Promise<void> {
  await Promise.all([publishRemovalNotification(ctx), trackRemoval(ctx)]);
}

/**
 * Remove a member from a company (BAL-690): the membership ends, the account stays. Needs
 * `manage_members`; removing an admin needs the owner-only `manage_org`; the owner and the
 * caller themselves are never removable. The repository write is a compare-and-set against the
 * role this action just read, so a concurrent role change reports "stale" instead of removing.
 * A repeat (or concurrent duplicate) is a quiet no-op: `{ success: true, removed: false }`.
 */
export async function removeCompanyMember(input: {
  companyId: string;
  userId: string;
}): Promise<RemoveCompanyMemberResult> {
  let session;
  try {
    session = await requireOnboardedUser();
  } catch {
    return fail('You must be signed in to do this.');
  }

  // The audit trail and the removed person's notice name `session.id` as the actor; under
  // impersonation that is the impersonated owner/admin, not the staff member acting.
  if (isImpersonatedSession(session)) {
    log.warn('Company member removal refused — impersonated session', {
      userId: session.id,
      impersonatorUserId: session.impersonatorUserId,
    });
    return fail(IMPERSONATION_ERROR);
  }

  const parsed = inputSchema.safeParse(input);
  if (!parsed.success) {
    return fail('Invalid request.');
  }
  const { companyId, userId } = parsed.data;

  try {
    const gate = await gateMemberRemoval(session, {
      partyType: 'company',
      partyId: companyId,
      userId,
    });
    if (!gate.ok) {
      const refusal = removalRefusalError(gate.refusal);
      return refusal === undefined ? { success: true, removed: false } : fail(refusal);
    }

    const outcome = await partyMembershipsRepository.endCompanyMembership({
      companyId,
      userId,
      actorUserId: session.id,
      expectedRole: gate.role,
    });

    if (outcome.outcome === 'stale') return fail(STALE_ERROR);
    if (outcome.outcome === 'refused_owner') return fail(OWNER_ROLE_ERROR);
    if (outcome.outcome === 'not_found') return { success: true, removed: false };

    await runPostCommitEffects({
      companyId,
      targetUserId: userId,
      actorUserId: session.id,
      removed: outcome,
    });
    log.info('Company member removed', {
      companyId,
      targetUserId: userId,
      actorUserId: session.id,
      removedRole: outcome.removedRole,
      joinMethod: outcome.joinMethod,
      cancelledInviteCount: outcome.cancelledInviteIds.length,
      personalWorkspaceCreated: outcome.personalWorkspaceId !== null,
    });
    revalidateTeamSurface('company');
    return { success: true, removed: true };
  } catch (error) {
    log.error('Failed to remove company member', {
      companyId,
      targetUserId: userId,
      actorUserId: session.id,
      error: error instanceof Error ? error.message : String(error),
      stack: error instanceof Error ? error.stack : undefined,
    });
    return fail(REMOVE_FAILED_ERROR);
  }
}
