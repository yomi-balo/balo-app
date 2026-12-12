'use server';

import 'server-only';

import { z } from 'zod';
import {
  partyMembershipsRepository,
  projectRequestsRepository,
  usersRepository,
  type EndCompanyMembershipResult,
} from '@balo/db';
import { evaluateMemberRemoval } from '@balo/shared/authz';
import { requireOnboardedUser } from '@/lib/auth/session';
import { isImpersonatedSession } from '@/lib/auth/impersonation';
import { log } from '@/lib/logging';
import { CAPABILITIES, hasCapability } from '@/lib/authz';
import { publishNotificationEvent } from '@/lib/notifications/publish';
import { emitMemberRemoved } from '@/lib/analytics/party-members';
import { countUpcomingBookingsByBooker } from '@/lib/team-members/upcoming-bookings';
import {
  NO_PERMISSION_ERROR,
  OWNER_ONLY_ERROR,
  OWNER_ROLE_ERROR,
  REMOVE_FAILED_ERROR,
  SELF_REMOVAL_ERROR,
  STALE_ERROR,
} from './member-action-errors';
import { partyNameOf, revalidateTeamSurface } from './party-scope';

export type RemoveCompanyMemberResult =
  | { success: true; removed: boolean }
  | { success: false; error: string };

const inputSchema = z.object({
  companyId: z.uuid(),
  userId: z.uuid(),
});

const FALLBACK_NAME = 'A teammate';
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

/**
 * A person's display name: first + last, else a fallback. The removed person's own fallback is
 * their email (they are the recipient); the actor's is neutral so the actor's email never
 * reaches the removed person.
 */
async function displayNameOf(
  userId: string,
  names: ReadonlyArray<{ id: string; firstName: string | null; lastName: string | null }>,
  options: { emailFallback: boolean }
): Promise<string> {
  const person = names.find((row) => row.id === userId);
  const full = [person?.firstName, person?.lastName].filter(Boolean).join(' ').trim();
  if (full.length > 0) return full;
  if (!options.emailFallback) return FALLBACK_NAME;
  return (await usersRepository.findEmailById(userId))?.email ?? FALLBACK_NAME;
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

type Gate = { ok: true; role: string } | { ok: false; result: RemoveCompanyMemberResult };

/**
 * Decide whether `actor` may remove `userId`, reading the target's LIVE role. Every refusal is
 * a friendly message; no role string is compared here — `evaluateMemberRemoval` and
 * `hasCapability` are the only places a role is interpreted.
 */
async function gateRemoval(
  actor: { id: string },
  input: z.infer<typeof inputSchema>
): Promise<Gate> {
  const { companyId, userId } = input;
  const scope = { companyId };

  // The coarse gate runs BEFORE any read of the target, so a non-manager gets one fixed refusal
  // whatever the target's state — the action is not an oracle for who sits on the team.
  if (!(await hasCapability(actor, CAPABILITIES.MANAGE_MEMBERS, scope))) {
    return { ok: false, result: fail(NO_PERMISSION_ERROR) };
  }
  if (userId === actor.id) {
    return { ok: false, result: fail(SELF_REMOVAL_ERROR) };
  }

  const role = await partyMembershipsRepository.getMemberRole('company', companyId, userId);
  if (role === undefined) {
    return { ok: false, result: { success: true, removed: false } };
  }

  const verdict = evaluateMemberRemoval(role);
  if (verdict.kind === 'refused') {
    return { ok: false, result: fail(OWNER_ROLE_ERROR) };
  }
  if (
    verdict.capability !== CAPABILITIES.MANAGE_MEMBERS &&
    !(await hasCapability(actor, verdict.capability, scope))
  ) {
    return { ok: false, result: fail(OWNER_ONLY_ERROR) };
  }
  return { ok: true, role };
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
    const gate = await gateRemoval(session, parsed.data);
    if (!gate.ok) {
      return gate.result;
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
