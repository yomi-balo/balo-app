import 'server-only';

import {
  agencyWorkRepository,
  partyMembershipsRepository,
  usersRepository,
  type EndAgencyMembershipResult,
  type PartyType,
} from '@balo/db';
import { evaluateMemberRemoval, roleHasCapability } from '@balo/shared/authz';
import { CAPABILITIES, hasCapability } from '@/lib/authz';
import { log } from '@/lib/logging';
import { disconnectAllCalendars } from '@/lib/api/calendar-disconnect';
import { publishNotificationEvent } from '@/lib/notifications/publish';
import { emitAgencyMemberDeparted } from '@/lib/analytics/party-members';
import {
  NO_PERMISSION_ERROR,
  OWNER_ONLY_ERROR,
  OWNER_ROLE_ERROR,
  SELF_REMOVAL_ERROR,
} from './member-action-errors';
import { partyNameOf, scopeOf } from './party-scope';

const FALLBACK_NAME = 'A teammate';
const AGENCY_NAME_FALLBACK = 'your agency';

export type RemovalRefusal = 'no_permission' | 'self' | 'not_member' | 'owner' | 'owner_only';

export type RemovalGate =
  | { ok: true; role: string; actorRole: string }
  | { ok: false; refusal: RemovalRefusal };

const REFUSAL_ERRORS: Record<Exclude<RemovalRefusal, 'not_member'>, string> = {
  no_permission: NO_PERMISSION_ERROR,
  self: SELF_REMOVAL_ERROR,
  owner: OWNER_ROLE_ERROR,
  owner_only: OWNER_ONLY_ERROR,
};

/** The user-facing copy for a refusal; undefined for `not_member`, which is a quiet no-op. */
export function removalRefusalError(refusal: RemovalRefusal): string | undefined {
  return refusal === 'not_member' ? undefined : REFUSAL_ERRORS[refusal];
}

/**
 * Decide whether `actor` may remove `userId` from a party, reading the target's LIVE role. Every
 * refusal is a code the caller maps to its own copy; the live roles of both parties are returned
 * so the write can compare-and-set against them; no role string is compared here —
 * `evaluateMemberRemoval`, `hasCapability` and `roleHasCapability` are the only places a role is
 * interpreted.
 */
export async function gateMemberRemoval(
  actor: { id: string },
  input: { partyType: PartyType; partyId: string; userId: string }
): Promise<RemovalGate> {
  const { partyType, partyId, userId } = input;
  const scope = scopeOf(partyType, partyId);

  // The coarse gate runs BEFORE any read of the target, so a non-manager gets one fixed refusal
  // whatever the target's state — the action is not an oracle for who sits on the team.
  if (!(await hasCapability(actor, CAPABILITIES.MANAGE_MEMBERS, scope))) {
    return { ok: false, refusal: 'no_permission' };
  }
  if (userId === actor.id) {
    return { ok: false, refusal: 'self' };
  }

  const [role, actorRole] = await Promise.all([
    partyMembershipsRepository.getMemberRole(partyType, partyId, userId),
    partyMembershipsRepository.getMemberRole(partyType, partyId, actor.id),
  ]);
  if (role === undefined) {
    return { ok: false, refusal: 'not_member' };
  }
  // Both capability checks below run off this one read of the actor's role, and the write
  // compare-and-sets against it, so a demotion between the coarse gate and the write is refused.
  if (actorRole === undefined || !roleHasCapability(actorRole, CAPABILITIES.MANAGE_MEMBERS)) {
    return { ok: false, refusal: 'no_permission' };
  }

  const verdict = evaluateMemberRemoval(role);
  if (verdict.kind === 'refused') {
    return { ok: false, refusal: 'owner' };
  }
  if (!roleHasCapability(actorRole, verdict.capability)) {
    return { ok: false, refusal: 'owner_only' };
  }
  return { ok: true, role, actorRole };
}

/**
 * A person's display name: first + last, else a fallback. The removed person's own fallback is
 * their email (they are the recipient); the actor's is neutral so the actor's email never
 * reaches the removed person.
 */
export async function displayNameOf(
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

export type EndedAgencyDeparture = Extract<EndAgencyMembershipResult, { outcome: 'ended' }>;

export interface AgencyDepartureContext {
  kind: 'removed' | 'left';
  agencyId: string;
  /** The departed member. */
  userId: string;
  /** The remover, or the leaver themselves. */
  actorUserId: string;
  ended: EndedAgencyDeparture;
}

function describeError(error: unknown): { error: string; stack: string | undefined } {
  return {
    error: error instanceof Error ? error.message : String(error),
    stack: error instanceof Error ? error.stack : undefined,
  };
}

/** How many live work items moved to "Needs an expert" with this departure; 0 if the read fails. */
async function countDepartedWork(agencyId: string, membershipId: string): Promise<number> {
  try {
    return await agencyWorkRepository.countAwaitingForMembership(membershipId);
  } catch (error) {
    log.warn('Agency departure live-work count failed', { agencyId, ...describeError(error) });
    return 0;
  }
}

/** Hands the disconnect to the API, whose retried job finishes it; a failed hop is logged here. */
async function disconnectDepartedCalendars(ctx: AgencyDepartureContext): Promise<void> {
  const expertProfileId = ctx.ended.departedExpertProfileId;
  if (expertProfileId === null) return;
  try {
    await disconnectAllCalendars(expertProfileId, ctx.ended.membershipId);
  } catch (error) {
    log.error('Calendar disconnect after agency departure failed', {
      expertProfileId,
      agencyId: ctx.agencyId,
      ...describeError(error),
    });
  }
}

async function publishDeparture(ctx: AgencyDepartureContext, liveWorkCount: number): Promise<void> {
  const { kind, agencyId, userId, actorUserId, ended } = ctx;
  try {
    const [partyName, names] = await Promise.all([
      partyNameOf('agency', agencyId),
      usersRepository.findNamesByIds(kind === 'removed' ? [userId, actorUserId] : [userId]),
    ]);
    const resolvedPartyName = partyName ?? AGENCY_NAME_FALLBACK;
    const personName = await displayNameOf(userId, names, { emailFallback: true });

    if (kind === 'left') {
      await publishNotificationEvent('party.member_left', {
        correlationId: ended.auditEventId,
        partyType: 'agency',
        partyId: agencyId,
        partyName: resolvedPartyName,
        userId,
        leaverName: personName,
        liveWorkCount,
      });
      return;
    }

    const actorName = await displayNameOf(actorUserId, names, { emailFallback: false });
    await publishNotificationEvent('party.member_removed', {
      correlationId: ended.auditEventId,
      partyType: 'agency',
      partyId: agencyId,
      partyName: resolvedPartyName,
      userId,
      actorUserId,
      removedName: personName,
      actorName,
      liveWorkCount,
      loginRetired: ended.loginRetired,
      hadExpertProfile: ended.hadExpertProfile,
      continuesSolo: ended.soloAgencyId !== null,
    });
  } catch (error) {
    log.warn('Agency departure notification failed', {
      agencyId,
      targetUserId: userId,
      kind,
      ...describeError(error),
    });
  }
}

function trackDeparture(ctx: AgencyDepartureContext, liveWorkCount: number): void {
  try {
    emitAgencyMemberDeparted({
      kind: ctx.kind,
      role: ctx.ended.endedRole,
      joinMethod: ctx.ended.joinMethod,
      liveWorkCount,
      loginRetired: ctx.ended.loginRetired,
      actorUserId: ctx.actorUserId,
    });
  } catch (error) {
    log.warn('Agency departure analytics failed', {
      agencyId: ctx.agencyId,
      targetUserId: ctx.userId,
      kind: ctx.kind,
      ...describeError(error),
    });
  }
}

/**
 * Everything that runs AFTER an agency departure committed: the calendar disconnect, the
 * notification and the analytics event, independently — a failure in one never drops another.
 * Each is logged and swallowed; the membership already ended, so the action must still report
 * success. Resolves the live-work count (0 if its read failed) for the caller's own feedback.
 */
export async function runAgencyDepartureEffects(ctx: AgencyDepartureContext): Promise<number> {
  const liveWorkCount = await countDepartedWork(ctx.agencyId, ctx.ended.membershipId);
  const pending = [disconnectDepartedCalendars(ctx), publishDeparture(ctx, liveWorkCount)];
  trackDeparture(ctx, liveWorkCount);
  await Promise.all(pending);
  return liveWorkCount;
}
