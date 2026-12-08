import { randomUUID } from 'node:crypto';
import type { MigratedCompanyInput, MigratedUserInput, MigratedUserRow } from '@balo/db';
import { mapWithConcurrency } from '@balo/shared/async';
import { UUID_PATTERN } from '../cli-usage';
import { ExtractError, safeErrorText } from '../contract';
import type { AccountTarget } from './account-target';
import {
  bubbleTypeOfEntity,
  emptyApplyResult,
  type ApplyExceptionKind,
  type ApplyResult,
} from './account-report';
import { USER_TYPE_KEY } from './captions';
import type { AccountPlan, BubbleAccountType, MappedUser, PlannedCompany } from './types';
import { BUBBLE_ID_METADATA_KEY, type WorkosUpdateInput, type WorkosUsers } from './workos-users';

/** The Balo user id and WorkOS user id a Bubble user is loaded under. */
interface UserIdentity {
  id: string;
  workosId: string;
}

interface ApplyContext {
  target: AccountTarget;
  workos: WorkosUsers;
  result: ApplyResult;
  existing: ReadonlyMap<string, MigratedUserRow>;
  /** Lower-cased email → the Bubble id of the live row holding it (null: made on the platform). */
  liveByEmail: ReadonlyMap<string, string | null>;
  /** Bubble user id → Balo user id, for every user this run loaded or found loaded. */
  loadedIds: Map<string, string>;
}

function report(
  ctx: ApplyContext,
  kind: ApplyExceptionKind,
  bubbleType: BubbleAccountType,
  bubbleId: string
): void {
  ctx.result.exceptions.push({ kind, bubbleType, bubbleId });
}

function reportFailure(
  ctx: ApplyContext,
  kind: 'user_failed' | 'company_failed',
  bubbleType: BubbleAccountType,
  bubbleId: string,
  error: unknown
): void {
  report(ctx, kind, bubbleType, bubbleId);
  const reason = safeErrorText(error);
  ctx.result.failureReasons[reason] = (ctx.result.failureReasons[reason] ?? 0) + 1;
}

/** The fields of a stored user (a product row or a WorkOS user) the loader keeps in step with Bubble. */
interface StoredIdentity {
  email: string;
  firstName: string | null;
  lastName: string | null;
  emailVerified: boolean;
}

/** WorkOS cannot clear a name, so a null planned name leaves WorkOS as it is. */
function workosChanges(
  user: MappedUser,
  current: StoredIdentity
): Omit<WorkosUpdateInput, 'userId'> {
  const changes: Omit<WorkosUpdateInput, 'userId'> = {};
  if (user.email !== current.email.toLowerCase()) changes.email = user.email;
  if (user.firstName !== null && user.firstName !== current.firstName) {
    changes.firstName = user.firstName;
  }
  if (user.lastName !== null && user.lastName !== current.lastName) {
    changes.lastName = user.lastName;
  }
  if (user.emailVerified !== current.emailVerified) changes.emailVerified = user.emailVerified;
  return changes;
}

async function syncExistingUser(
  user: MappedUser,
  row: MigratedUserRow,
  ctx: ApplyContext
): Promise<UserIdentity> {
  const changes = workosChanges(user, row);
  if (Object.keys(changes).length > 0) {
    await ctx.workos.updateUser({ userId: row.workosId, ...changes });
  }
  return { id: row.id, workosId: row.workosId };
}

/**
 * A user with no row yet. WorkOS is checked by email first, so a user an earlier run created for
 * this Bubble user, whose insert then failed, is reused: its `externalId` (the Balo id it was
 * created with) is adopted and its name and verified flag are brought level with Bubble. A WorkOS
 * user the loader did not create for this Bubble user (no `bubbleId` tag, or another one) is never
 * reused or changed: it may be someone's live account. Creation never sets a password and never
 * sends mail.
 */
async function resolveNewUser(
  user: MappedUser,
  ctx: ApplyContext
): Promise<UserIdentity | undefined> {
  const found = await ctx.workos.findByEmail(user.email);
  if (found === undefined) {
    const id = randomUUID();
    const created = await ctx.workos.createUser({
      email: user.email,
      ...(user.firstName === null ? {} : { firstName: user.firstName }),
      ...(user.lastName === null ? {} : { lastName: user.lastName }),
      emailVerified: user.emailVerified,
      externalId: id,
      metadata: { [BUBBLE_ID_METADATA_KEY]: user.bubbleId },
    });
    ctx.result.workos.created += 1;
    return { id, workosId: created.id };
  }
  if (found.metadata[BUBBLE_ID_METADATA_KEY] !== user.bubbleId) {
    report(ctx, 'workos_user_not_ours', USER_TYPE_KEY, user.bubbleId);
    return undefined;
  }
  if (found.externalId !== null && !UUID_PATTERN.test(found.externalId)) {
    report(ctx, 'user_workos_external_id_conflict', USER_TYPE_KEY, user.bubbleId);
    return undefined;
  }
  const id = found.externalId === null ? randomUUID() : found.externalId.toLowerCase();
  const changes = {
    ...workosChanges(user, found),
    ...(found.externalId === null ? { externalId: id } : {}),
  };
  if (Object.keys(changes).length > 0) {
    await ctx.workos.updateUser({ userId: found.id, ...changes });
  }
  ctx.result.workos.reused += 1;
  return { id, workosId: found.id };
}

function toUserInput(user: MappedUser, identity: UserIdentity): MigratedUserInput {
  return {
    id: identity.id,
    workosId: identity.workosId,
    legacyBubbleId: user.bubbleId,
    email: user.email,
    emailVerified: user.emailVerified,
    firstName: user.firstName,
    lastName: user.lastName,
    phone: user.phone,
    timezone: user.timezone,
    currency: user.currency,
    countryCode: user.countryCode,
    status: user.status,
    signupIntent: user.signupIntent,
    createdAt: user.createdAt,
  };
}

/** Why this user cannot be written at all, reported; undefined when it can. */
function blockedKind(user: MappedUser, ctx: ApplyContext): ApplyExceptionKind | undefined {
  if (ctx.existing.get(user.bubbleId)?.deleted === true) return 'user_deleted_in_target';
  const holder = ctx.liveByEmail.get(user.email);
  if (holder !== undefined && holder !== user.bubbleId) return 'user_email_in_target';
  return undefined;
}

async function loadUser(user: MappedUser, ctx: ApplyContext): Promise<void> {
  try {
    const blocked = blockedKind(user, ctx);
    if (blocked !== undefined) {
      report(ctx, blocked, USER_TYPE_KEY, user.bubbleId);
      return;
    }
    const row = ctx.existing.get(user.bubbleId);
    const identity =
      row === undefined ? await resolveNewUser(user, ctx) : await syncExistingUser(user, row, ctx);
    if (identity === undefined) return;
    const outcome = await ctx.target.upsertUser(toUserInput(user, identity));
    ctx.result.users[outcome] += 1;
    ctx.loadedIds.set(user.bubbleId, identity.id);
  } catch (error) {
    reportFailure(ctx, 'user_failed', USER_TYPE_KEY, user.bubbleId, error);
  }
}

/** The company with its loaded members; undefined when its owner did not load. */
function toCompanyInput(company: PlannedCompany, ctx: ApplyContext): MigratedCompanyInput | null {
  const members = company.members.flatMap((member) => {
    const userId = ctx.loadedIds.get(member.userBubbleId);
    return userId === undefined
      ? []
      : [
          {
            userId,
            role: member.role,
            joinMethod: member.joinMethod,
            joinedAt: member.joinedAt,
            setActiveWhenUnset: member.setActiveWhenUnset,
          },
        ];
  });
  if (!members.some((member) => member.role === 'owner')) return null;
  const actorUserId =
    company.claimDomain === null ? undefined : ctx.loadedIds.get(company.claimDomain.actorBubbleId);
  return {
    entity: company.entity,
    bubbleId: company.bubbleId,
    name: company.name,
    isPersonal: company.isPersonal,
    createdAt: company.createdAt,
    members,
    claimDomain:
      company.claimDomain === null || actorUserId === undefined
        ? null
        : { domain: company.claimDomain.domain, actorUserId },
  };
}

async function loadCompany(company: PlannedCompany, ctx: ApplyContext): Promise<void> {
  const bubbleType = bubbleTypeOfEntity(company.entity);
  try {
    const input = toCompanyInput(company, ctx);
    if (input === null) {
      report(ctx, 'company_owner_not_loaded', bubbleType, company.bubbleId);
      return;
    }
    const result = await ctx.target.upsertCompanyWithMembers(input);
    const { companies, memberships, domains } = ctx.result;
    companies[result.company] += 1;
    for (const outcome of ['created', 'updated', 'unchanged'] as const) {
      memberships[outcome] += result.memberships[outcome];
    }
    if (result.domain?.outcome === 'captured') domains.captured += 1;
    if (result.domain?.outcome === 'already_owned') domains.alreadyOwned += 1;
    if (result.skippedDeleted.memberships > 0) {
      report(ctx, 'membership_removed_in_target', bubbleType, company.bubbleId);
    }
    if (result.skippedDeleted.domain) {
      report(ctx, 'org_domain_released_in_target', bubbleType, company.bubbleId);
    }
    if (result.domain?.outcome === 'skipped') {
      domains.skipped += 1;
      if (result.domain.reason === 'already_claimed') {
        report(ctx, 'org_domain_already_claimed', bubbleType, company.bubbleId);
      }
    }
  } catch (error) {
    reportFailure(ctx, 'company_failed', bubbleType, company.bubbleId, error);
  }
}

/** Stops the run before any write when the WorkOS key belongs to another environment than the target. */
async function assertSameWorkosEnvironment(
  target: AccountTarget,
  workos: WorkosUsers
): Promise<void> {
  const workosId = await target.findAnyLiveWorkosId();
  if (workosId === undefined) return;
  if ((await workos.getUser(workosId)) === undefined) {
    throw new ExtractError('WORKOS_API_KEY does not match the target environment');
  }
}

/**
 * Writes the plan: users first (WorkOS, then the product row), then companies with their members
 * and domain claims. Both phases run one item at a time. A failure on one item is recorded and the
 * run carries on, so a re-run only has the failed items left to do.
 */
export async function applyAccountPlan(
  plan: AccountPlan,
  target: AccountTarget,
  workos: WorkosUsers
): Promise<ApplyResult> {
  await target.ensureIdMap();
  await assertSameWorkosEnvironment(target, workos);

  const [rows, liveRows] = await Promise.all([
    target.findUsersByLegacyIds(plan.users.map((user) => user.bubbleId)),
    target.findLiveUsersByEmails(plan.users.map((user) => user.email)),
  ]);
  const ctx: ApplyContext = {
    target,
    workos,
    result: emptyApplyResult(),
    existing: new Map(rows.map((row) => [row.legacyBubbleId, row])),
    liveByEmail: new Map(liveRows.map((row) => [row.email, row.legacyBubbleId])),
    loadedIds: new Map(),
  };

  // Serial on purpose: WorkOS is throttled to one call at a time, and a company needs its users' ids.
  await mapWithConcurrency(plan.users, 1, (user) => loadUser(user, ctx));
  await mapWithConcurrency(plan.companies, 1, (company) => loadCompany(company, ctx));
  return ctx.result;
}
