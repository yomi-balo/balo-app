import { eq, and, isNull, isNotNull, sql, type SQL } from 'drizzle-orm';
import { CAPABILITIES, roleHasCapability } from '@balo/shared/authz';
import { db } from '../client';
import {
  expertPayoutDetails,
  expertProfiles,
  type ExpertPayoutDetails,
  type BeneficiaryStatus,
} from '../schema';
import type { DbExecutor } from './_shared/db-executor';
import { partyMembershipsRepository } from './party-memberships';

// ── Input types ──────────────────────────────────────────────────

interface UpsertPayoutInput {
  countryCode: string;
  currency: string;
  transferMethod: string;
  entityType: string;
  tradingName?: string | null;
  formValues: Record<string, string>;
  encryptedAccountNumber?: string | null;
  encryptedIban?: string | null;
  encryptedRoutingNumber?: string | null;
}

/**
 * What `adoptLegacyProfileDetails` did with a profile's pre-BAL-688 details row:
 * - `adopted`: stamped with the profile's agency, which had no live details;
 * - `superseded`: soft-deleted, because the agency's live details win the tie rule;
 * - `replaced`: stamped with the agency, and the agency's live details it beat soft-deleted;
 * - `none`: nothing to do (no live unstamped row, or the profile has no agency).
 */
export type AdoptLegacyPayoutDetailsOutcome = 'adopted' | 'superseded' | 'replaced' | 'none';

/** One live details row, as the tie rule between two of an agency's rows sees it. */
export interface PayoutDetailsTieCandidate {
  id: string;
  /** NULL when the row was saved through the agency path. */
  expertProfileId: string | null;
  /** The row's profile's user is the agency's live owner. */
  isOwnerRow: boolean;
  verifiedAt: Date | null;
  beneficiaryRegisteredAt: Date | null;
  createdAt: Date;
}

/** Which of two rows keeps the agency's payout details. */
export type PayoutDetailsWinner = 'current' | 'legacy';

/** When the row was last proven good, or null when it never was. */
function verifiedRecency(candidate: PayoutDetailsTieCandidate): number | null {
  const at = candidate.verifiedAt ?? candidate.beneficiaryRegisteredAt;
  return at === null ? null : at.getTime();
}

/**
 * Negative when `a` ranks before `b`: the later verification (or beneficiary registration)
 * first, a row with neither last, then the later `created_at`, then the lower id. Migration
 * 0135's backfill uses these recency keys too, after two keys this rule does not have: a row
 * already stamped with the agency ranks first (so re-running the migration changes nothing),
 * and a row whose user is soft-deleted ranks last.
 */
function compareByRecency(a: PayoutDetailsTieCandidate, b: PayoutDetailsTieCandidate): number {
  const aVerified = verifiedRecency(a);
  const bVerified = verifiedRecency(b);
  if (aVerified !== bVerified) {
    if (aVerified === null) return 1;
    if (bVerified === null) return -1;
    return bVerified - aVerified;
  }
  const byCreated = b.createdAt.getTime() - a.createdAt.getTime();
  if (byCreated !== 0) return byCreated;
  return a.id < b.id ? -1 : 1;
}

/**
 * The tie rule for an agency's payout details (BAL-688): the owner's row wins; without one, the
 * most recently verified. `current` is the agency's live row and `legacy` a profile's
 * pre-BAL-688 row about to join it.
 *
 * 1. `current` wins when it was saved through the agency path (no profile) or is the owner's.
 * 2. Else `legacy` wins when it is the owner's.
 * 3. Else the more recently verified wins (a never-verified row loses to a verified one, however
 *    new), then the more recently created, then the lower id.
 *
 * Pure: `adoptLegacyProfileDetails` and the backfill's dry-run prediction both call it.
 */
export function pickPayoutDetailsWinner(
  current: PayoutDetailsTieCandidate,
  legacy: PayoutDetailsTieCandidate
): PayoutDetailsWinner {
  if (current.expertProfileId === null || current.isOwnerRow) return 'current';
  if (legacy.isOwnerRow) return 'legacy';
  return compareByRecency(current, legacy) <= 0 ? 'current' : 'legacy';
}

/** The agency's live details row. Every agency-keyed read and write goes through this. */
function liveForAgency(agencyId: string): SQL | undefined {
  return and(eq(expertPayoutDetails.agencyId, agencyId), isNull(expertPayoutDetails.deletedAt));
}

/** A profile's live pre-BAL-688 row: keyed by the profile, not yet stamped with an agency. */
function liveLegacyForProfile(expertProfileId: string): SQL | undefined {
  return and(
    eq(expertPayoutDetails.expertProfileId, expertProfileId),
    isNull(expertPayoutDetails.agencyId),
    isNull(expertPayoutDetails.deletedAt)
  );
}

/** A details row's tie-rule facts, with the user of the profile it was saved for. */
interface TieRow extends Omit<PayoutDetailsTieCandidate, 'isOwnerRow'> {
  profileUserId: string | null;
}

async function selectTieRow(exec: DbExecutor, where: SQL | undefined): Promise<TieRow | undefined> {
  const [row] = await exec
    .select({
      id: expertPayoutDetails.id,
      expertProfileId: expertPayoutDetails.expertProfileId,
      verifiedAt: expertPayoutDetails.verifiedAt,
      beneficiaryRegisteredAt: expertPayoutDetails.beneficiaryRegisteredAt,
      createdAt: expertPayoutDetails.createdAt,
      profileUserId: expertProfiles.userId,
    })
    .from(expertPayoutDetails)
    .leftJoin(expertProfiles, eq(expertProfiles.id, expertPayoutDetails.expertProfileId))
    .where(where)
    .limit(1);
  return row;
}

/**
 * True when `userId` holds the owner-only `manage_org` on the agency. The role is read through
 * the membership repository and interpreted by the shared capability map, never compared here.
 */
async function isAgencyOwner(
  exec: DbExecutor,
  agencyId: string,
  userId: string | null
): Promise<boolean> {
  if (userId === null) return false;
  const role = await partyMembershipsRepository.getMemberRole('agency', agencyId, userId, exec);
  return role !== undefined && roleHasCapability(role, CAPABILITIES.MANAGE_ORG);
}

async function toTieCandidate(
  exec: DbExecutor,
  row: TieRow,
  agencyId: string | null
): Promise<PayoutDetailsTieCandidate> {
  const { profileUserId, ...candidate } = row;
  const isOwnerRow = agencyId === null ? false : await isAgencyOwner(exec, agencyId, profileUserId);
  return { ...candidate, isOwnerRow };
}

/**
 * Keeps `updated_at` as it is: it keys the Airwallex idempotency key, so adoption must not move
 * it.
 */
const keepUpdatedAt = sql`${expertPayoutDetails.updatedAt}`;

// ── Repository ───────────────────────────────────────────────────

/**
 * Payout details belong to the agency (ADR-1034): one live row per agency, keyed by `agency_id`.
 * A solo expert's details sit on their agency of one. Rows are written with `expert_profile_id`
 * NULL; that column survives only for the build this one replaces.
 */
export const payoutsRepository = {
  /** The agency's live payout details, if any. */
  async findByAgencyId(agencyId: string): Promise<ExpertPayoutDetails | undefined> {
    return db.query.expertPayoutDetails.findFirst({ where: liveForAgency(agencyId) });
  },

  /**
   * Create or replace the agency's payout details. Every save resets verification and the
   * Airwallex beneficiary, so the new details are registered afresh.
   *
   * The arbiter is the partial unique `expert_payout_details_agency_live_uq`, and `targetWhere`
   * restates its predicate exactly (Postgres picks a partial index as arbiter only then, else
   * 42P10). A soft-deleted row is outside that index, so it never conflicts: a save after one
   * inserts a fresh row.
   */
  async upsertPayoutDetails(
    agencyId: string,
    data: UpsertPayoutInput
  ): Promise<ExpertPayoutDetails> {
    const fields = {
      countryCode: data.countryCode,
      currency: data.currency,
      transferMethod: data.transferMethod,
      entityType: data.entityType,
      tradingName: data.tradingName ?? null,
      formValues: data.formValues,
      encryptedAccountNumber: data.encryptedAccountNumber ?? null,
      encryptedIban: data.encryptedIban ?? null,
      encryptedRoutingNumber: data.encryptedRoutingNumber ?? null,
      verifiedAt: null,
      verifiedBy: null,
      airwallexBeneficiaryId: null,
      beneficiaryRegisteredAt: null,
      beneficiaryStatus: null,
    };

    const [result] = await db
      .insert(expertPayoutDetails)
      .values({ agencyId, expertProfileId: null, ...fields })
      .onConflictDoUpdate({
        target: expertPayoutDetails.agencyId,
        targetWhere: and(
          isNull(expertPayoutDetails.deletedAt),
          isNotNull(expertPayoutDetails.agencyId)
        ),
        set: { ...fields, updatedAt: new Date() },
      })
      .returning();

    if (result === undefined) {
      throw new Error(`expert_payout_details upsert returned no row for agency ${agencyId}`);
    }
    return result;
  },

  /** Record the Airwallex beneficiary outcome on the agency's live payout details. */
  async updateBeneficiaryStatus(
    agencyId: string,
    data: {
      airwallexBeneficiaryId?: string;
      beneficiaryStatus: BeneficiaryStatus;
      beneficiaryRegisteredAt?: Date;
    }
  ): Promise<void> {
    await db
      .update(expertPayoutDetails)
      .set({
        ...(data.airwallexBeneficiaryId !== undefined && {
          airwallexBeneficiaryId: data.airwallexBeneficiaryId,
        }),
        beneficiaryStatus: data.beneficiaryStatus,
        ...(data.beneficiaryRegisteredAt !== undefined && {
          beneficiaryRegisteredAt: data.beneficiaryRegisteredAt,
        }),
        updatedAt: new Date(),
      })
      .where(liveForAgency(agencyId));
  },

  /** True when the agency has live payout details. */
  async hasPayoutDetails(agencyId: string): Promise<boolean> {
    const row = await db.query.expertPayoutDetails.findFirst({
      where: liveForAgency(agencyId),
      columns: { id: true },
    });

    return row !== undefined;
  },

  /**
   * The agency's live details as the tie rule sees them, or undefined when it has none. For the
   * expert-agency backfill's dry-run prediction.
   */
  async findAgencyTieCandidate(agencyId: string): Promise<PayoutDetailsTieCandidate | undefined> {
    const row = await selectTieRow(db, liveForAgency(agencyId));
    return row === undefined ? undefined : toTieCandidate(db, row, agencyId);
  },

  /**
   * A profile's live pre-BAL-688 details row as the tie rule sees it, or undefined when it has
   * none. `isOwnerRow` is read against `agencyId` (false when null: an agency the backfill has
   * not provisioned yet has no owner to read). For the expert-agency backfill's dry run.
   */
  async findLegacyTieCandidate(
    expertProfileId: string,
    agencyId: string | null
  ): Promise<PayoutDetailsTieCandidate | undefined> {
    const row = await selectTieRow(db, liveLegacyForProfile(expertProfileId));
    return row === undefined ? undefined : toTieCandidate(db, row, agencyId);
  },

  /**
   * Moves one profile's pre-BAL-688 details row onto the profile's agency, in one transaction.
   * For the one-off expert-agency backfill script only, run after the profile is linked.
   *
   * The legacy row is the profile's live row with `agency_id` NULL. With no live details on the
   * agency it takes the agency (`adopted`). Otherwise `pickPayoutDetailsWinner` decides: the
   * agency's row wins and the legacy row is soft-deleted (`superseded`), or the legacy row wins,
   * the agency's row is soft-deleted and the legacy row takes the agency (`replaced`). No write
   * moves `updated_at` or touches a beneficiary column, so nothing re-registers.
   */
  async adoptLegacyProfileDetails(
    expertProfileId: string
  ): Promise<AdoptLegacyPayoutDetailsOutcome> {
    return db.transaction(async (tx) => {
      const [profile] = await tx
        .select({ agencyId: expertProfiles.agencyId })
        .from(expertProfiles)
        .where(eq(expertProfiles.id, expertProfileId))
        .limit(1);
      const agencyId = profile?.agencyId ?? null;
      if (agencyId === null) return 'none';

      const legacyRow = await selectTieRow(tx, liveLegacyForProfile(expertProfileId));
      if (legacyRow === undefined) return 'none';

      const stampLegacy = async (): Promise<void> => {
        await tx
          .update(expertPayoutDetails)
          .set({ agencyId, updatedAt: keepUpdatedAt })
          .where(eq(expertPayoutDetails.id, legacyRow.id));
      };
      const softDeleteRow = async (id: string): Promise<void> => {
        await tx
          .update(expertPayoutDetails)
          .set({ deletedAt: new Date(), updatedAt: keepUpdatedAt })
          .where(eq(expertPayoutDetails.id, id));
      };

      const currentRow = await selectTieRow(tx, liveForAgency(agencyId));
      if (currentRow === undefined) {
        await stampLegacy();
        return 'adopted';
      }

      const winner = pickPayoutDetailsWinner(
        await toTieCandidate(tx, currentRow, agencyId),
        await toTieCandidate(tx, legacyRow, agencyId)
      );
      if (winner === 'current') {
        await softDeleteRow(legacyRow.id);
        return 'superseded';
      }

      // The agency's row goes first: the partial unique allows one live stamped row per agency.
      await softDeleteRow(currentRow.id);
      await stampLegacy();
      return 'replaced';
    });
  },
};
