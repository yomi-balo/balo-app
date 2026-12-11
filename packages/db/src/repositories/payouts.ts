import { eq, and, isNull, isNotNull, sql, type SQL } from 'drizzle-orm';
import { db } from '../client';
import {
  expertPayoutDetails,
  expertProfiles,
  type ExpertPayoutDetails,
  type BeneficiaryStatus,
} from '../schema';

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
 * - `superseded`: soft-deleted, because the agency already has live details;
 * - `none`: nothing to do (no live unstamped row, or the profile has no agency).
 */
export type AdoptLegacyPayoutDetailsOutcome = 'adopted' | 'superseded' | 'none';

/** The agency's live details row. Every agency-keyed read and write goes through this. */
function liveForAgency(agencyId: string): SQL | undefined {
  return and(eq(expertPayoutDetails.agencyId, agencyId), isNull(expertPayoutDetails.deletedAt));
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
   * Moves one profile's pre-BAL-688 details row onto the profile's agency, in one transaction:
   * migration 0134's loser and winner statements for a single profile. For the one-off
   * expert-agency backfill script only, run after the profile is linked to an agency.
   *
   * The legacy row is the profile's live row with `agency_id` NULL. When the agency already has
   * live details it is soft-deleted (`superseded`); otherwise it takes the agency (`adopted`).
   * Neither write moves `updated_at` or touches a beneficiary column, so nothing re-registers.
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

      const [legacy] = await tx
        .select({ id: expertPayoutDetails.id })
        .from(expertPayoutDetails)
        .where(
          and(
            eq(expertPayoutDetails.expertProfileId, expertProfileId),
            isNull(expertPayoutDetails.agencyId),
            isNull(expertPayoutDetails.deletedAt)
          )
        )
        .limit(1);
      if (legacy === undefined) return 'none';

      const [current] = await tx
        .select({ id: expertPayoutDetails.id })
        .from(expertPayoutDetails)
        .where(liveForAgency(agencyId))
        .limit(1);

      if (current !== undefined) {
        await tx
          .update(expertPayoutDetails)
          .set({ deletedAt: new Date(), updatedAt: keepUpdatedAt })
          .where(eq(expertPayoutDetails.id, legacy.id));
        return 'superseded';
      }

      await tx
        .update(expertPayoutDetails)
        .set({ agencyId, updatedAt: keepUpdatedAt })
        .where(eq(expertPayoutDetails.id, legacy.id));
      return 'adopted';
    });
  },
};
