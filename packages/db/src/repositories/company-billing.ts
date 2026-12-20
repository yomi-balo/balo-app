import { eq } from 'drizzle-orm';
import { db } from '../client';
import { companyBillingDetails, type CompanyBillingDetails } from '../schema';
// Direct relative imports (NOT the ./index barrel, NOT '@balo/db/repositories') to
// avoid any import cycle. Neither project-requests.ts nor companies.ts may import this file.
import { companiesRepository } from './companies';
import { projectRequestsRepository } from './project-requests';
import type { KickoffTaxLockOutcome } from './_shared/lock-request-tax-tx';

// ── Input types ──────────────────────────────────────────────────

interface UpsertCompanyBillingInput {
  companyId: string;
  legalName: string;
  countryCode: string; // char(2), e.g. 'AU'
  taxId?: string | null;
  address?: string | null;
  billingEmail: string;
  submittedByUserId: string;
}

/**
 * BAL-712 — the upserted billing row, plus whether the same transaction also filled the
 * company's own still-NULL country from it (the caller emits `company_country_set` only
 * when it did).
 */
export interface UpsertCompanyBillingResult {
  details: CompanyBillingDetails;
  companyCountryFilled: boolean;
}

// ── Repository ───────────────────────────────────────────────────

export const companyBillingRepository = {
  /**
   * Upsert the single current billing-identity record for a company. Whole-row
   * last-write-wins: every mutable column (including `submittedByUserId`, which
   * records who last wrote, and an explicit `updatedAt`) is in the `set` clause.
   * `companyId` is the conflict target and never mutated. INSERT … ON CONFLICT DO
   * UPDATE — no read-then-write, no soft-delete.
   *
   * BAL-712: in the SAME transaction, fill `companies.country_code` from this country
   * while it is still NULL (`fillCountryIfNull`), so the two commit together. An
   * already-set company country is never overwritten; the billing country wins at read
   * time instead (ADR-1066).
   */
  async upsertByCompanyId(input: UpsertCompanyBillingInput): Promise<UpsertCompanyBillingResult> {
    return db.transaction(async (tx) => {
      const [details] = await tx
        .insert(companyBillingDetails)
        .values({
          companyId: input.companyId,
          legalName: input.legalName,
          countryCode: input.countryCode,
          taxId: input.taxId ?? null,
          address: input.address ?? null,
          billingEmail: input.billingEmail,
          submittedByUserId: input.submittedByUserId,
        })
        .onConflictDoUpdate({
          target: [companyBillingDetails.companyId],
          set: {
            legalName: input.legalName,
            countryCode: input.countryCode,
            taxId: input.taxId ?? null,
            address: input.address ?? null,
            billingEmail: input.billingEmail,
            submittedByUserId: input.submittedByUserId,
            updatedAt: new Date(),
          },
        })
        .returning();

      if (details === undefined) {
        throw new Error('Failed to upsert company billing details');
      }

      const companyCountryFilled = await companiesRepository.fillCountryIfNull(
        input.companyId,
        input.countryCode,
        tx
      );
      return { details, companyCountryFilled };
    });
  },

  /** Find the current billing details for a company (single current fact, no soft-delete). */
  async findByCompanyId(companyId: string): Promise<CompanyBillingDetails | undefined> {
    return db.query.companyBillingDetails.findFirst({
      where: eq(companyBillingDetails.companyId, companyId),
    });
  },
};

/**
 * Safe, idempotent primitive that auto-confirms a request's `client_billing`
 * kickoff gate ONLY when it is applicable, delegating the actual write to
 * `projectRequestsRepository.confirmKickoffGate`, which also locks the tax (BAL-713).
 *
 * Under normal sequential use it does not throw on a valid-but-not-ready request:
 *  1. Unknown / soft-deleted request → throw (fail loud on a bad/dead id).
 *  2. Gate already confirmed → no-op (checked BEFORE status, so a progressed
 *     request never trips the status guard).
 *  3. No billing captured for the company → no-op (nothing to auto-confirm).
 *  4. Request not yet `accepted` → no-op (mirrors confirmKickoffGate's own status
 *     guard so the common not-ready case never surfaces InvalidKickoffStateError).
 *  5. Applicable → delegate to the idempotent, FOR-UPDATE-locked gate confirmer.
 *
 * Returns `null` on every no-op arm, and the tax-lock outcome when the gate was confirmed,
 * so the caller can log and track it (`@balo/db` emits no analytics).
 *
 * Concurrency note: the step-4 status check is unlocked. If another writer advances
 * the request from `accepted` to `kickoff_approved` between step 4 and the delegated
 * call, confirmKickoffGate will throw InvalidKickoffStateError. That window is left
 * to fail loud rather than swallowed — in the real workflow it is unreachable, since
 * confirming this gate is a prerequisite of kickoff approval.
 *
 * Import direction is one-way: this file imports `project-requests`, never the
 * reverse.
 */
export async function ensureClientBillingGateConfirmed(
  requestId: string
): Promise<KickoffTaxLockOutcome | null> {
  const request = await projectRequestsRepository.findById(requestId);
  if (request === undefined) {
    throw new Error(`Project request not found: ${requestId}`);
  }

  if (request.clientBillingConfirmedAt !== null) {
    return null;
  }

  const billing = await companyBillingRepository.findByCompanyId(request.companyId);
  if (billing === undefined) {
    return null;
  }

  if (request.status !== 'accepted') {
    return null;
  }

  const { taxLock } = await projectRequestsRepository.confirmKickoffGate({
    id: requestId,
    gate: 'client_billing',
  });
  return taxLock;
}
