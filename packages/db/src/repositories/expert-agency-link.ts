import { and, asc, eq, exists, inArray, isNotNull, isNull, or, sql, type SQL } from 'drizzle-orm';
import {
  extractEmailDomain,
  isBlockedDomain,
  suggestCompanyNameFromEmail,
} from '@balo/shared/domains';
import { soloAgencyName } from '@balo/shared/parties';
import { db } from '../client';
import {
  agencyMembers,
  creditSessions,
  expertPayoutDetails,
  expertPayoutRecords,
  expertProfiles,
  users,
  type ApplicationStatus,
} from '../schema';
import { agenciesRepository } from './agencies';
import { expertsRepository, ExpertAgencyAlreadyLinkedError } from './experts';
import { partyDomainsRepository } from './party-domains';
import { partyMembershipsRepository } from './party-memberships';

/**
 * expert-agency-link (BAL-356 / ADR-1034, extracted by BAL-688) — the DB-only core of the expert
 * application's agency step: which agency an expert belongs to, and linking their profile to it.
 * It composes repositories and imports no web code, so both the wizard (through `apps/web`'s
 * `runLinkExpertAgency`) and the one-off API backfill script resolve an agency the same way.
 * It publishes nothing; a caller that wants the join or provision notices sends them after
 * `link` returns.
 *
 * BAL-699 adds the profile-less entry point, `setUpMembership`: an agency owner or admin who
 * does not consult joins or provisions their agency with no expert profile, resolved by the
 * same `resolve` so the two entry points never disagree about which agency an email belongs to.
 *
 * Its result types are structurally equal to the client-safe `apps/web/src/lib/expert-agency/
 * types.ts`, which stays type-only so client components never pull in `@balo/db`.
 */

/** A resolved agency, as the join card shows it: no PII, no full row. */
export interface ExpertAgencyResolvedSummary {
  id: string;
  name: string;
  memberCount: number;
}

/** Why an email cannot join or provision an agency, so a caller can say which fix applies. */
export type ExpertAgencySoloReason = 'unverified' | 'personal_domain' | 'company_domain';

/** The read-only resolution: join an agency, provision one for the email's domain, or go solo. */
export type ExpertAgencyResolution =
  | { kind: 'join'; agency: ExpertAgencyResolvedSummary }
  | { kind: 'provision'; name: string }
  | { kind: 'solo'; reason: ExpertAgencySoloReason };

/** What `link` did: a resolution kind, or the no-op when the profile already has an agency. */
export type ExpertAgencyLinkOutcome = 'join' | 'provision' | 'solo' | 'already_linked';

export interface ExpertAgencyLinkInput {
  userId: string;
  email: string;
  /**
   * DB-sourced verification state of `email`. ADR-1034: an unverified email resolves to SOLO; it
   * can never provision or join a domain.
   */
  emailVerified: boolean;
  /** For the solo agency's internal payout-entity name (never shown to the solo expert). */
  firstName: string | null;
  lastName: string | null;
  expertProfileId: string;
}

export interface ExpertAgencyLinkResult {
  outcome: ExpertAgencyLinkOutcome;
  agencyId: string;
  /** True only on a fresh create or join: gates the caller's post-commit notifications. */
  fresh: boolean;
  membershipId?: string;
}

/** What `setUpMembership` needs: the DB-sourced email and verified flag, and a name for a new agency. */
export interface AgencySetUpInput {
  userId: string;
  email: string;
  /** DB-sourced verification state of `email`; an unverified email is refused. */
  emailVerified: boolean;
  firstName: string | null;
  lastName: string | null;
}

/**
 * What `setUpMembership` did. `fresh` is true only when this call wrote a membership, which gates
 * the caller's post-commit notifications. `refused` writes nothing.
 */
export type AgencySetUpResult =
  | { outcome: 'provision' | 'join'; agencyId: string; fresh: boolean; membershipId?: string }
  | { outcome: 'already_member'; agencyId: string; fresh: false }
  | { outcome: 'refused'; reason: ExpertAgencySoloReason };

/** A profile with no agency, with what `resolve` and `link` need about its user. */
export interface ProfileMissingAgency {
  expertProfileId: string;
  applicationStatus: ApplicationStatus;
  userId: string;
  email: string;
  emailVerified: boolean;
  firstName: string | null;
  lastName: string | null;
}

/**
 * A linked profile the backfill left half done: it has an agency, but still has a live
 * pre-BAL-688 payout details row, or an engagement-less payout record, with no agency.
 */
export interface LinkedProfileWithUnadoptedPayouts {
  expertProfileId: string;
  applicationStatus: ApplicationStatus;
  userId: string;
  agencyId: string;
  hasUnadoptedPayoutDetails: boolean;
  hasUnstampedPayoutRecords: boolean;
}

/**
 * The order the backfill links profiles in: approved first, so an approved expert becomes the
 * owner of a domain agency the run provisions when one exists, then under review, then submitted.
 */
const LINK_PRIORITY: readonly ApplicationStatus[] = ['approved', 'under_review', 'submitted'];

/** 0 for the first status in {@link LINK_PRIORITY}, 1 for the next, and so on; the rest last. */
function linkPriority(): SQL {
  const branches = LINK_PRIORITY.map(
    (status, index) =>
      sql`when ${expertProfiles.applicationStatus} = ${status} then ${sql.raw(String(index))}`
  );
  const separator = sql.raw(' ');
  return sql`case ${sql.join(branches, separator)} else ${sql.raw(String(LINK_PRIORITY.length))} end`;
}

/** The profile has a live payout details row keyed by it and not yet stamped with an agency. */
function unadoptedDetailsExist(): SQL {
  return exists(
    db
      .select({ id: expertPayoutDetails.id })
      .from(expertPayoutDetails)
      .where(
        and(
          eq(expertPayoutDetails.expertProfileId, expertProfiles.id),
          isNull(expertPayoutDetails.agencyId),
          isNull(expertPayoutDetails.deletedAt)
        )
      )
  );
}

/**
 * The profile has a payout record with no payee whose session has no engagement: the records
 * `expertPayoutRecordsRepository.stampPayeeFromProfile` stamps. A record backed by an engagement
 * keeps its pin, NULL or not, so it never counts.
 */
function unstampedRecordsExist(): SQL {
  return exists(
    db
      .select({ id: expertPayoutRecords.id })
      .from(expertPayoutRecords)
      .innerJoin(creditSessions, eq(creditSessions.id, expertPayoutRecords.sessionId))
      .where(
        and(
          eq(expertPayoutRecords.expertProfileId, expertProfiles.id),
          isNull(expertPayoutRecords.agencyId),
          isNull(creditSessions.engagementId)
        )
      )
  );
}

/**
 * Links the profile to the agency the user already belongs to, when they have a live membership
 * (BAL-699). The membership and its role are untouched, and nothing is published (`fresh` is
 * false). The oldest membership wins when there is more than one. `undefined` when the user has
 * no membership, so the caller resolves by email as before. The membership read and the link
 * share one transaction, so the profile is never linked to an agency the user has just left.
 */
async function linkToExistingMembership(
  input: ExpertAgencyLinkInput
): Promise<ExpertAgencyLinkResult | undefined> {
  return db.transaction(async (tx) => {
    const [membership] = await tx
      .select({ agencyId: agencyMembers.agencyId })
      .from(agencyMembers)
      .where(and(eq(agencyMembers.userId, input.userId), isNull(agencyMembers.deletedAt)))
      .orderBy(asc(agencyMembers.joinedAt), asc(agencyMembers.id))
      .limit(1);
    if (membership === undefined) return undefined;
    await expertsRepository.linkAgency(input.expertProfileId, membership.agencyId, tx);
    return { outcome: 'join', agencyId: membership.agencyId, fresh: false };
  });
}

/** The corporate domain of `email`; throws when it has none, which `resolve` rules out upstream. */
function provisionDomain(email: string): string {
  const domain = extractEmailDomain(email);
  if (domain === null) {
    // The provision branch is only reached for a real corporate domain; guard rather than
    // assert non-null.
    throw new Error('expertAgencyLink.link: provision resolved without a usable domain');
  }
  return domain;
}

async function resolveAndLink(input: ExpertAgencyLinkInput): Promise<ExpertAgencyLinkResult> {
  // Idempotency: a profile that already has an agency ran this step already (resume, double
  // click, or a backfill re-run), so it is a no-op: no second agency, no notification.
  const existing = await expertsRepository.findProfileById(input.expertProfileId);
  if (existing?.agencyId) {
    return { outcome: 'already_linked', agencyId: existing.agencyId, fresh: false };
  }

  // A user who already belongs to an agency (an owner or admin who set it up without a profile)
  // links the new profile to THAT agency, whatever their email's domain resolves to.
  const joined = await linkToExistingMembership(input);
  if (joined !== undefined) return joined;

  // Re-resolve from the DB-sourced email and verified flag; a caller's earlier resolution is
  // never trusted. An unverified email short-circuits to solo.
  const resolved = await expertAgencyLinkRepository.resolve(input.email, input.emailVerified);
  const actorUserId = input.userId;

  switch (resolved.kind) {
    case 'join': {
      const result = await agenciesRepository.joinExisting({
        agencyId: resolved.agency.id,
        userId: input.userId,
        expertProfileId: input.expertProfileId,
        actorUserId,
      });
      return {
        outcome: 'join',
        agencyId: resolved.agency.id,
        fresh: result.outcome === 'joined',
        membershipId: result.membershipId,
      };
    }
    case 'provision': {
      const result = await agenciesRepository.provision({
        name: resolved.name || soloAgencyName(input.firstName, input.lastName),
        domain: provisionDomain(input.email),
        userId: input.userId,
        expertProfileId: input.expertProfileId,
        actorUserId,
      });
      return { outcome: 'provision', agencyId: result.agencyId, fresh: true };
    }
    case 'solo': {
      const result = await agenciesRepository.provisionSolo({
        name: soloAgencyName(input.firstName, input.lastName),
        userId: input.userId,
        expertProfileId: input.expertProfileId,
        actorUserId,
      });
      return { outcome: 'solo', agencyId: result.agencyId, fresh: true };
    }
  }
}

export const expertAgencyLinkRepository = {
  /**
   * The read-only expert→agency resolution. Performs no writes.
   *
   * - email NOT verified                    → SOLO `unverified` (ADR-1034: membership follows the VERIFIED
   *                                            email; an unproven one never provisions or joins)
   * - blocked / no usable domain            → SOLO `personal_domain` (freemail or disposable: independent)
   * - domain unowned                        → PROVISION (the signer becomes owner)
   * - domain owned by a COMPANY             → SOLO `company_domain` (an agency can't claim a company domain)
   * - domain owned by an AGENCY (row found) → JOIN that agency, unconditionally (no mode or
   *                                            authority gating; that is the company-only path)
   * - domain owned by an AGENCY (row gone)  → PROVISION (defensive: a dangling owner)
   *
   * The verified-email gate is checked first, before any domain lookup, so it fails safe to the
   * independent path.
   */
  async resolve(email: string, emailVerified: boolean): Promise<ExpertAgencyResolution> {
    if (emailVerified !== true) {
      return { kind: 'solo', reason: 'unverified' };
    }

    const domain = extractEmailDomain(email);
    if (domain === null || isBlockedDomain(domain)) {
      return { kind: 'solo', reason: 'personal_domain' };
    }

    const owner = await partyDomainsRepository.findActiveByDomain(domain);
    if (owner === undefined) {
      return { kind: 'provision', name: suggestCompanyNameFromEmail(email) };
    }

    if (owner.partyType !== 'agency') {
      return { kind: 'solo', reason: 'company_domain' };
    }

    const summary = await agenciesRepository.getSummaryById(owner.partyId);
    if (summary === undefined) {
      return { kind: 'provision', name: suggestCompanyNameFromEmail(email) };
    }

    return { kind: 'join', agency: summary };
  },

  /**
   * Links the profile to the agency `resolve` picks: joins it, provisions it, or provisions a
   * solo agency of one. Write-once: when a concurrent request linked the profile first, its
   * transaction rolls this one back and the outcome is the same `already_linked` no-op as a
   * resume.
   */
  async link(input: ExpertAgencyLinkInput): Promise<ExpertAgencyLinkResult> {
    try {
      return await resolveAndLink(input);
    } catch (error) {
      if (error instanceof ExpertAgencyAlreadyLinkedError) {
        return { outcome: 'already_linked', agencyId: error.existingAgencyId, fresh: false };
      }
      throw error;
    }
  },

  /**
   * The profile-less entry point (BAL-699): an owner or admin who does not consult gets their
   * agency without an expert profile. Idempotent and write-once per user:
   *  - the user already holds a live membership → `already_member` with that agency, nothing
   *    written (a resume or double submit);
   *  - `resolve` says solo → `refused` with its reason, nothing written (no agency of one is
   *    made: an agency needs a verified corporate domain);
   *  - `join` → the base role through `joinExisting`, no profile;
   *  - `provision` → the user founds the agency as owner and the domain is captured, no profile.
   * `AgencyDomainCaptureConflictError` propagates when a concurrent provision won the domain; the
   * retry resolves to `join`. Publishes nothing; `fresh` tells the caller whether to.
   */
  async setUpMembership(input: AgencySetUpInput): Promise<AgencySetUpResult> {
    const [existingAgencyId] = await partyMembershipsRepository.listLiveAgencyIds(input.userId);
    if (existingAgencyId !== undefined) {
      return { outcome: 'already_member', agencyId: existingAgencyId, fresh: false };
    }

    const resolved = await expertAgencyLinkRepository.resolve(input.email, input.emailVerified);
    switch (resolved.kind) {
      case 'solo':
        return { outcome: 'refused', reason: resolved.reason };
      case 'join': {
        const result = await agenciesRepository.joinExisting({
          agencyId: resolved.agency.id,
          userId: input.userId,
          actorUserId: input.userId,
        });
        return {
          outcome: 'join',
          agencyId: resolved.agency.id,
          fresh: result.outcome === 'joined',
          membershipId: result.membershipId,
        };
      }
      case 'provision': {
        const result = await agenciesRepository.provision({
          name: resolved.name || soloAgencyName(input.firstName, input.lastName),
          domain: provisionDomain(input.email),
          userId: input.userId,
          actorUserId: input.userId,
        });
        return {
          outcome: 'provision',
          agencyId: result.agencyId,
          fresh: true,
          membershipId: result.ownerMembershipId,
        };
      }
    }
  },

  /**
   * Profiles in `statuses` that have no agency, whose user is live. For the one-off expert-agency
   * backfill script, in the order it links them: approved first, then under review, then
   * submitted, so an approved expert becomes the owner of a domain agency the run provisions; then
   * oldest first, then by id.
   */
  async listProfilesMissingAgency(
    statuses: readonly ApplicationStatus[]
  ): Promise<ProfileMissingAgency[]> {
    if (statuses.length === 0) return [];

    return db
      .select({
        expertProfileId: expertProfiles.id,
        applicationStatus: expertProfiles.applicationStatus,
        userId: users.id,
        email: users.email,
        emailVerified: users.emailVerified,
        firstName: users.firstName,
        lastName: users.lastName,
      })
      .from(expertProfiles)
      .innerJoin(users, eq(users.id, expertProfiles.userId))
      .where(
        and(
          isNull(expertProfiles.agencyId),
          inArray(expertProfiles.applicationStatus, [...statuses]),
          isNull(users.deletedAt)
        )
      )
      .orderBy(asc(linkPriority()), asc(expertProfiles.createdAt), asc(expertProfiles.id));
  },

  /**
   * Linked profiles the backfill left half done (`link` committed, then adopting the payout
   * details or stamping the payout records failed), oldest first. Also catches rows the build
   * this one replaces wrote with no agency. For the one-off expert-agency backfill script, which
   * adopts and stamps each one again; both steps are idempotent.
   */
  async listLinkedProfilesWithUnadoptedPayouts(): Promise<LinkedProfileWithUnadoptedPayouts[]> {
    const details = unadoptedDetailsExist();
    const records = unstampedRecordsExist();
    const rows = await db
      .select({
        expertProfileId: expertProfiles.id,
        applicationStatus: expertProfiles.applicationStatus,
        userId: expertProfiles.userId,
        agencyId: expertProfiles.agencyId,
        hasUnadoptedPayoutDetails: sql<boolean>`${details}`,
        hasUnstampedPayoutRecords: sql<boolean>`${records}`,
      })
      .from(expertProfiles)
      .where(and(isNotNull(expertProfiles.agencyId), or(details, records)))
      .orderBy(asc(expertProfiles.createdAt), asc(expertProfiles.id));

    return rows.flatMap(({ agencyId, ...row }) =>
      agencyId === null ? [] : [{ ...row, agencyId }]
    );
  },
};
