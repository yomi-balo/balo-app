import { extractEmailDomain, isBlockedDomain, normalizeDomain } from '@balo/shared/domains';
import type { LandedRecord } from '../contract';
import { COMPANY_CAPTIONS, COMPANY_TYPE_KEY, USER_CAPTIONS, USER_TYPE_KEY } from './captions';
import { isExcluded } from './exclusions';
import { mapUser } from './map-user';
import type {
  AccountPlan,
  MappedUser,
  PlanCounts,
  PlanException,
  PlanExceptionKind,
  PlannedCompany,
  PlannedMember,
} from './types';

export interface PlanAccountsInput {
  users: readonly LandedRecord[];
  companies: readonly LandedRecord[];
  excludedEmails: ReadonlySet<string>;
}

interface UserPool {
  loaded: MappedUser[];
  excludedIds: Set<string>;
  noEmail: number;
  duplicateCopies: number;
}

interface CompanyDraft {
  record: LandedRecord;
  members: MappedUser[];
  owner: MappedUser;
  isOrganisation: boolean;
  domain: string;
  name: string | null;
}

function compareText(a: string, b: string): number {
  if (a < b) return -1;
  return a > b ? 1 : 0;
}

function byCreatedThenId(
  a: { createdAt: Date; bubbleId: string },
  b: { createdAt: Date; bubbleId: string }
): number {
  return a.createdAt.getTime() - b.createdAt.getTime() || compareText(a.bubbleId, b.bubbleId);
}

function readText(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed === '' ? null : trimmed;
}

function readIdList(value: unknown): Set<string> {
  if (!Array.isArray(value)) return new Set();
  return new Set(value.filter((id): id is string => typeof id === 'string' && id !== ''));
}

function sameSet(a: ReadonlySet<string>, b: ReadonlySet<string>): boolean {
  return a.size === b.size && [...a].every((id) => b.has(id));
}

function workspaceName(owner: MappedUser): string {
  return owner.firstName === null ? 'My Workspace' : `${owner.firstName}'s Workspace`;
}

function classifyUsers(
  records: readonly LandedRecord[],
  excludedEmails: ReadonlySet<string>,
  exceptions: PlanException[]
): UserPool {
  const pool: UserPool = { loaded: [], excludedIds: new Set(), noEmail: 0, duplicateCopies: 0 };
  const candidates: MappedUser[] = [];
  for (const record of records) {
    const mapped = mapUser(record);
    if ('exception' in mapped) {
      pool.noEmail += 1;
      exceptions.push({
        kind: mapped.exception,
        bubbleType: USER_TYPE_KEY,
        bubbleId: record.bubbleId,
      });
    } else if (isExcluded(mapped.email, excludedEmails)) {
      pool.excludedIds.add(mapped.bubbleId);
    } else {
      candidates.push(mapped);
    }
  }
  const copies = new Map<string, number>();
  for (const user of candidates) copies.set(user.email, (copies.get(user.email) ?? 0) + 1);
  for (const user of candidates) {
    if ((copies.get(user.email) ?? 0) > 1) {
      pool.duplicateCopies += 1;
      exceptions.push({
        kind: 'user_duplicate_email',
        bubbleType: USER_TYPE_KEY,
        bubbleId: user.bubbleId,
      });
    } else {
      pool.loaded.push(user);
    }
  }
  return pool;
}

function groupBy<T>(items: readonly T[], key: (item: T) => string | null): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const item of items) {
    const k = key(item);
    if (k === null) continue;
    const group = groups.get(k) ?? [];
    group.push(item);
    groups.set(k, group);
  }
  return groups;
}

function pickOwner(
  members: readonly MappedUser[],
  adminId: string | null
): { owner: MappedUser; adminIsMember: boolean } {
  const admin = members.find((member) => member.bubbleId === adminId);
  if (admin !== undefined) return { owner: admin, adminIsMember: true };
  const [earliest] = [...members].sort(byCreatedThenId);
  if (earliest === undefined) throw new Error('company has no member');
  return { owner: earliest, adminIsMember: false };
}

function isOrganisation(members: readonly MappedUser[], domain: string): boolean {
  if (members.length >= 2) return true;
  const [only] = members;
  return only !== undefined && !only.hasExpertProfile && domain !== '';
}

interface CompanyContext {
  exceptions: PlanException[];
  counts: PlanCounts;
  allUsersByCompany: Map<string, Set<string>>;
  loadedByCompany: Map<string, MappedUser[]>;
  excludedIds: ReadonlySet<string>;
}

function push(exceptions: PlanException[], kind: PlanExceptionKind, bubbleId: string): void {
  exceptions.push({ kind, bubbleType: COMPANY_TYPE_KEY, bubbleId });
}

function draftCompany(record: LandedRecord, ctx: CompanyContext): CompanyDraft | undefined {
  const members = ctx.loadedByCompany.get(record.bubbleId) ?? [];
  if (members.length === 0) {
    const allMembers = ctx.allUsersByCompany.get(record.bubbleId) ?? new Set<string>();
    const allExcluded =
      allMembers.size > 0 && [...allMembers].every((id) => ctx.excludedIds.has(id));
    ctx.counts[allExcluded ? 'companiesExcluded' : 'companiesNoMember'] += 1;
    push(ctx.exceptions, allExcluded ? 'company_excluded' : 'company_no_member', record.bubbleId);
    return undefined;
  }
  const { payload } = record;
  const domain = normalizeDomain(readText(payload[COMPANY_CAPTIONS.domain]) ?? '');
  const { owner, adminIsMember } = pickOwner(members, readText(payload[COMPANY_CAPTIONS.admin]));
  if (!adminIsMember) push(ctx.exceptions, 'company_admin_not_member', record.bubbleId);
  const staff = readIdList(payload[COMPANY_CAPTIONS.staff]);
  if (!sameSet(staff, ctx.allUsersByCompany.get(record.bubbleId) ?? new Set<string>())) {
    push(ctx.exceptions, 'company_staff_mismatch', record.bubbleId);
  }
  return {
    record,
    members,
    owner,
    isOrganisation: isOrganisation(members, domain),
    domain,
    name: readText(payload[COMPANY_CAPTIONS.name]),
  };
}

/** The 2.0 sign-up rule: the owner's email is verified and sits on the company's own domain. */
function ownerProvesDomain(draft: CompanyDraft): boolean {
  return draft.owner.emailVerified && extractEmailDomain(draft.owner.email) === draft.domain;
}

/**
 * The organisations that may claim their domain, once the owner's verified email has proved it.
 * Of those sharing a domain: most members first, then oldest, then lowest Bubble id.
 */
function rankDomainClaims(
  drafts: readonly CompanyDraft[],
  ctx: CompanyContext
): Map<string, string> {
  const claimed = new Map<string, string>();
  const candidates: CompanyDraft[] = [];
  for (const draft of drafts) {
    if (!draft.isOrganisation || draft.domain === '') continue;
    if (isBlockedDomain(draft.domain)) {
      ctx.counts.domainsBlocked += 1;
      push(ctx.exceptions, 'org_domain_blocked', draft.record.bubbleId);
    } else if (ownerProvesDomain(draft)) {
      candidates.push(draft);
    } else {
      ctx.counts.domainsUnproven += 1;
      push(ctx.exceptions, 'domain_unproven', draft.record.bubbleId);
    }
  }
  for (const group of groupBy(candidates, (draft) => draft.domain).values()) {
    const ranked = [...group].sort(
      (a, b) =>
        b.members.length - a.members.length ||
        byCreatedThenId(
          { createdAt: a.record.createdDate, bubbleId: a.record.bubbleId },
          { createdAt: b.record.createdDate, bubbleId: b.record.bubbleId }
        )
    );
    ranked.forEach((draft, index) => {
      if (index === 0) {
        claimed.set(draft.record.bubbleId, draft.domain);
        ctx.counts.domainsClaimed += 1;
      } else {
        ctx.counts.domainsSharedLost += 1;
        push(ctx.exceptions, 'org_domain_shared_lost', draft.record.bubbleId);
      }
    });
  }
  return claimed;
}

function laterOf(a: Date, b: Date): Date {
  return a.getTime() >= b.getTime() ? a : b;
}

function memberFor(
  draft: CompanyDraft,
  member: MappedUser,
  claimedDomain: string | undefined
): PlannedMember {
  const joinedAt = laterOf(member.createdAt, draft.record.createdDate);
  if (member.bubbleId === draft.owner.bubbleId) {
    return {
      userBubbleId: member.bubbleId,
      role: 'owner',
      joinMethod: 'personal_workspace',
      joinedAt,
      setActiveWhenUnset: false,
    };
  }
  const matchesDomain =
    claimedDomain !== undefined && extractEmailDomain(member.email) === claimedDomain;
  return {
    userBubbleId: member.bubbleId,
    role: member.roleActive === 'client-admin' ? 'admin' : 'member',
    joinMethod: matchesDomain ? 'domain_match' : 'invite',
    joinedAt,
    setActiveWhenUnset: draft.isOrganisation,
  };
}

function plannedCompany(
  draft: CompanyDraft,
  claimedDomain: string | undefined,
  exceptions: PlanException[]
): PlannedCompany {
  if (draft.isOrganisation && draft.name === null) {
    push(exceptions, 'company_name_missing', draft.record.bubbleId);
  }
  return {
    entity: 'company',
    bubbleId: draft.record.bubbleId,
    name: draft.name ?? workspaceName(draft.owner),
    isPersonal: !draft.isOrganisation,
    createdAt: draft.record.createdDate,
    members: draft.members
      .map((member) => memberFor(draft, member, claimedDomain))
      .sort((a, b) => compareText(a.userBubbleId, b.userBubbleId)),
    claimDomain:
      claimedDomain === undefined
        ? null
        : { domain: claimedDomain, actorBubbleId: draft.owner.bubbleId },
  };
}

function personalWorkspaceFor(user: MappedUser): PlannedCompany {
  return {
    entity: 'personal_workspace',
    bubbleId: user.bubbleId,
    name: workspaceName(user),
    isPersonal: true,
    createdAt: user.createdAt,
    members: [
      {
        userBubbleId: user.bubbleId,
        role: 'owner',
        joinMethod: 'personal_workspace',
        joinedAt: user.createdAt,
        setActiveWhenUnset: false,
      },
    ],
    claimDomain: null,
  };
}

function emptyCounts(): PlanCounts {
  return {
    usersRead: 0,
    usersToLoad: 0,
    usersExcluded: 0,
    usersDuplicateEmail: 0,
    usersNoEmail: 0,
    phonesDropped: 0,
    timezonesNulled: 0,
    companiesRead: 0,
    organisations: 0,
    personalCompanies: 0,
    extraWorkspaces: 0,
    companiesNoMember: 0,
    companiesExcluded: 0,
    membershipsByRole: { owner: 0, admin: 0, member: 0 },
    domainsClaimed: 0,
    domainsBlocked: 0,
    domainsSharedLost: 0,
    domainsUnproven: 0,
  };
}

/** Every user record's `Company`, before exclusion and email checks, for the Staff comparison. */
function indexAllUsersByCompany(records: readonly LandedRecord[]): Map<string, Set<string>> {
  const index = new Map<string, Set<string>>();
  for (const record of records) {
    const companyId = readText(record.payload[USER_CAPTIONS.company]);
    if (companyId === null) continue;
    const ids = index.get(companyId) ?? new Set<string>();
    ids.add(record.bubbleId);
    index.set(companyId, ids);
  }
  return index;
}

function tally(counts: PlanCounts, companies: readonly PlannedCompany[]): void {
  for (const company of companies) {
    if (company.entity === 'personal_workspace') counts.extraWorkspaces += 1;
    else if (company.isPersonal) counts.personalCompanies += 1;
    else counts.organisations += 1;
    for (const member of company.members) counts.membershipsByRole[member.role] += 1;
  }
}

/**
 * Turns the landed users and companies into the rows to write. Pure: no I/O, and an unmapped
 * option value throws before anything is planned.
 */
export function planAccounts(input: PlanAccountsInput): AccountPlan {
  const exceptions: PlanException[] = [];
  const counts = emptyCounts();
  const pool = classifyUsers(input.users, input.excludedEmails, exceptions);
  const companyIds = new Set(input.companies.map((record) => record.bubbleId));
  const ctx: CompanyContext = {
    exceptions,
    counts,
    allUsersByCompany: indexAllUsersByCompany(input.users),
    loadedByCompany: groupBy(pool.loaded, (user) => user.companyBubbleId),
    excludedIds: pool.excludedIds,
  };

  const drafts = input.companies.flatMap((record) => draftCompany(record, ctx) ?? []);
  const claims = rankDomainClaims(drafts, ctx);
  const companies = drafts.map((draft) =>
    plannedCompany(draft, claims.get(draft.record.bubbleId), exceptions)
  );

  const owners = new Set(drafts.map((draft) => draft.owner.bubbleId));
  for (const user of pool.loaded) {
    if (user.companyBubbleId === null || !companyIds.has(user.companyBubbleId)) {
      exceptions.push({
        kind: 'user_company_missing',
        bubbleType: USER_TYPE_KEY,
        bubbleId: user.bubbleId,
      });
    }
    if (!owners.has(user.bubbleId)) companies.push(personalWorkspaceFor(user));
  }

  tally(counts, companies);
  counts.usersRead = input.users.length;
  counts.usersToLoad = pool.loaded.length;
  counts.usersExcluded = pool.excludedIds.size;
  counts.usersDuplicateEmail = pool.duplicateCopies;
  counts.usersNoEmail = pool.noEmail;
  counts.phonesDropped = pool.loaded.filter((user) => user.phoneDropped).length;
  counts.timezonesNulled = pool.loaded.filter((user) => user.timezoneNulled).length;
  counts.companiesRead = input.companies.length;

  return { users: pool.loaded, companies, exceptions, counts };
}
