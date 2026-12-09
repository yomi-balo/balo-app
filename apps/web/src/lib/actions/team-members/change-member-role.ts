'use server';

import 'server-only';

import { z } from 'zod';
import { revalidatePath } from 'next/cache';
import {
  agenciesRepository,
  companiesRepository,
  partyMembershipsRepository,
  type PartyType,
} from '@balo/db';
import { evaluateRoleChange, MEMBERSHIP_ROLES, roleChangeKind } from '@balo/shared/authz';
import { requireOnboardedUser } from '@/lib/auth/session';
import { log } from '@/lib/logging';
import { CAPABILITIES, hasCapability, type Capability, type CapabilityScope } from '@/lib/authz';
import { publishNotificationEvent } from '@/lib/notifications/publish';
import { emitMemberRoleChanged } from '@/lib/analytics/party-members';

export type ChangeMemberRoleResult =
  | { success: true; changed: boolean }
  | { success: false; error: string };

const inputSchema = z.object({
  partyType: z.enum(['company', 'agency']),
  partyId: z.uuid(),
  userId: z.uuid(),
  toRole: z.enum([...MEMBERSHIP_ROLES.company, ...MEMBERSHIP_ROLES.agency]),
});

const OWNER_ROLE_ERROR =
  'Every team keeps one owner. To hand ownership to someone else, contact Balo support.';
const OWNER_ONLY_ERROR = 'Only the owner can change or remove an admin.';
const NO_PERMISSION_ERROR = 'You do not have permission to do this.';
const STALE_ERROR = 'Their access just changed. Refresh to see the latest.';

function fail(error: string): ChangeMemberRoleResult {
  return { success: false, error };
}

function scopeOf(partyType: PartyType, partyId: string): CapabilityScope {
  return partyType === 'company' ? { companyId: partyId } : { agencyId: partyId };
}

function deniedMessage(capability: Capability): string {
  return capability === CAPABILITIES.MANAGE_ORG ? OWNER_ONLY_ERROR : NO_PERMISSION_ERROR;
}

async function partyNameOf(partyType: PartyType, partyId: string): Promise<string | undefined> {
  if (partyType === 'company') {
    return (await companiesRepository.findNameById(partyId))?.name;
  }
  return (await agenciesRepository.getSummaryById(partyId))?.name;
}

interface RoleChangedContext {
  partyType: PartyType;
  partyId: string;
  targetUserId: string;
  actorUserId: string;
  fromRole: string;
  toRole: string;
  auditEventId: string;
}

/**
 * Everything that runs AFTER the role-change transaction committed: the owner-FYI lookup,
 * the notification, the analytics event and the cache bust. A failure here is logged and
 * swallowed — the role already changed, so the action must still report success.
 */
async function runPostCommitEffects(ctx: RoleChangedContext): Promise<void> {
  try {
    const [memberIds, ownerIds, partyName] = await Promise.all([
      partyMembershipsRepository.listMemberUserIds(ctx.partyType, ctx.partyId),
      partyMembershipsRepository.listUserIdsWithCapability(
        ctx.partyType,
        ctx.partyId,
        CAPABILITIES.MANAGE_ORG
      ),
      partyNameOf(ctx.partyType, ctx.partyId),
    ]);

    const change = roleChangeKind(ctx.toRole);
    const [firstOwnerId] = ownerIds;
    const actorIsOwner = ownerIds.includes(ctx.actorUserId);
    const ownerUserId = change === 'made_admin' && !actorIsOwner ? firstOwnerId : undefined;

    await publishNotificationEvent('party.member_role_changed', {
      correlationId: ctx.auditEventId,
      partyType: ctx.partyType,
      partyId: ctx.partyId,
      partyName: partyName ?? 'your team',
      userId: ctx.targetUserId,
      actorUserId: ctx.actorUserId,
      change,
      ...(ownerUserId === undefined ? {} : { ownerUserId }),
    });

    emitMemberRoleChanged({
      partyType: ctx.partyType,
      fromRole: ctx.fromRole,
      toRole: ctx.toRole,
      memberCount: memberIds.length,
      actorUserId: ctx.actorUserId,
    });
  } catch (error) {
    log.warn('Member role change side effects failed', {
      partyType: ctx.partyType,
      partyId: ctx.partyId,
      targetUserId: ctx.targetUserId,
      error: error instanceof Error ? error.message : String(error),
    });
  }
}

type Gate = { ok: true; fromRole: string } | { ok: false; result: ChangeMemberRoleResult };

/**
 * Decide whether `actor` may move `userId` to `toRole`, reading the target's and the
 * actor's LIVE roles. Every refusal is a friendly message; no role string is compared here —
 * `evaluateRoleChange` and `hasCapability` are the only places a role is interpreted.
 */
async function gateRoleChange(
  actor: { id: string },
  input: z.infer<typeof inputSchema>
): Promise<Gate> {
  const { partyType, partyId, userId, toRole } = input;
  const scope = scopeOf(partyType, partyId);

  // The coarse gate runs BEFORE any read of the target, so a non-manager gets one fixed refusal
  // whatever the target's state — the action is not an oracle for who sits on the team or at
  // what role. The owner-only check (when the change needs it) follows the target read.
  if (!(await hasCapability(actor, CAPABILITIES.MANAGE_MEMBERS, scope))) {
    return { ok: false, result: fail(NO_PERMISSION_ERROR) };
  }

  const fromRole = await partyMembershipsRepository.getMemberRole(partyType, partyId, userId);
  if (fromRole === undefined) {
    return { ok: false, result: fail('This person is no longer on the team.') };
  }

  const verdict = evaluateRoleChange(partyType, fromRole, toRole);
  if (verdict.kind === 'refused') {
    return {
      ok: false,
      result: fail(verdict.reason === 'owner_role' ? OWNER_ROLE_ERROR : 'Invalid request.'),
    };
  }

  if (
    verdict.kind === 'requires' &&
    verdict.capability !== CAPABILITIES.MANAGE_MEMBERS &&
    !(await hasCapability(actor, verdict.capability, scope))
  ) {
    return { ok: false, result: fail(deniedMessage(verdict.capability)) };
  }
  if (verdict.kind === 'unchanged') {
    return { ok: false, result: { success: true, changed: false } };
  }
  return { ok: true, fromRole };
}

/**
 * Change a member's role between admin and the party's base role (BAL-684, ADR-1029
 * (BAL-684 edit)). Making a member an admin needs `manage_members`; changing an existing admin
 * (demoting them) needs the owner-only `manage_org`; the owner role is never assignable or
 * changeable. The
 * repository write is a compare-and-set against the role this action just read, so a
 * concurrent change reports "stale" instead of overwriting.
 */
export async function changeMemberRole(input: {
  partyType: PartyType;
  partyId: string;
  userId: string;
  toRole: string;
}): Promise<ChangeMemberRoleResult> {
  let session;
  try {
    session = await requireOnboardedUser();
  } catch {
    return fail('You must be signed in to do this.');
  }

  const parsed = inputSchema.safeParse(input);
  if (!parsed.success) {
    return fail('Invalid request.');
  }
  const { partyType, partyId, userId, toRole } = parsed.data;

  try {
    const gate = await gateRoleChange(session, parsed.data);
    if (!gate.ok) {
      return gate.result;
    }

    const outcome = await partyMembershipsRepository.changeRole({
      partyType,
      partyId,
      userId,
      fromRole: gate.fromRole,
      toRole,
      actorUserId: session.id,
    });

    if (outcome.outcome === 'stale') return fail(STALE_ERROR);
    if (outcome.outcome === 'refused_owner') return fail(OWNER_ROLE_ERROR);
    if (outcome.outcome === 'unchanged') return { success: true, changed: false };

    await runPostCommitEffects({
      partyType,
      partyId,
      targetUserId: userId,
      actorUserId: session.id,
      fromRole: gate.fromRole,
      toRole,
      auditEventId: outcome.auditEventId,
    });
    log.info('Member role changed', {
      partyType,
      partyId,
      targetUserId: userId,
      fromRole: gate.fromRole,
      toRole,
      actorUserId: session.id,
    });
    revalidatePath(partyType === 'company' ? '/settings/team' : '/expert/settings');
    return { success: true, changed: true };
  } catch (error) {
    log.error('Failed to change member role', {
      partyType,
      partyId,
      targetUserId: userId,
      toRole,
      actorUserId: session.id,
      error: error instanceof Error ? error.message : String(error),
      stack: error instanceof Error ? error.stack : undefined,
    });
    return fail('Could not change this role. Please try again.');
  }
}
