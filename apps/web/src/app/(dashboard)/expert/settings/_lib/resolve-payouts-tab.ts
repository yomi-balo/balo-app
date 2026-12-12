import 'server-only';

import {
  agenciesRepository,
  partyMembershipsRepository,
  payoutsRepository,
  type BeneficiaryStatus,
  type ExpertPayoutDetails,
} from '@balo/db';
import { isSoloAgency } from '@balo/shared/parties';
import { hasCapability, CAPABILITIES } from '@/lib/authz';
import { resolveAgencyOwnerName } from '@/lib/agency/agency-owner-name';
import type { PayoutDetailsSummary } from '../_components/payouts-tab';
import { DEFAULT_PAYOUTS_VIEWER, type PayoutsViewer } from '../_types/payouts-viewer';
import { getAgencyExpertStanding } from '@/lib/agency/expert-standing';

export interface PayoutsTabResult {
  viewer: PayoutsViewer;
  initialPayoutDetails: PayoutDetailsSummary | null;
}

const AGENCY_NAME_FALLBACK = 'Your agency';

const SOLO_NO_DETAILS: PayoutsTabResult = {
  viewer: DEFAULT_PAYOUTS_VIEWER,
  initialPayoutDetails: null,
};

function toSummary(row: ExpertPayoutDetails | undefined): PayoutDetailsSummary | null {
  if (row === undefined) return null;
  return {
    countryCode: row.countryCode,
    currency: row.currency,
    transferMethod: row.transferMethod,
    entityType: row.entityType,
    tradingName: row.tradingName ?? null,
    formValues: row.formValues as Record<string, string>,
    verifiedAt: row.verifiedAt?.toISOString() ?? null,
    beneficiaryStatus: (row.beneficiaryStatus as BeneficiaryStatus) ?? null,
  };
}

async function resolveManagerTab(
  user: { id: string },
  agencyId: string
): Promise<PayoutsTabResult> {
  const [summary, details, agencyRole, standing] = await Promise.all([
    agenciesRepository.getSummaryById(agencyId),
    payoutsRepository.findByAgencyId(agencyId),
    partyMembershipsRepository.getMemberRole('agency', agencyId, user.id),
    getAgencyExpertStanding(agencyId),
  ]);
  const initialPayoutDetails = toSummary(details);
  const role = agencyRole ?? null;

  if (summary === undefined || isSoloAgency(standing)) {
    return { viewer: { kind: 'solo', agencyRole: role }, initialPayoutDetails };
  }
  // No approved expert yet: the tab shows a note in place of the form.
  const locked = standing.approvedCount === 0 ? { inReviewCount: standing.inReviewCount } : null;
  return {
    viewer: { kind: 'manager', agencyName: summary.name, agencyRole: role, locked },
    initialPayoutDetails,
  };
}

/**
 * A member never loads the agency's bank details: `findByAgencyId` is not called, so nothing
 * sensitive can reach the page props. They get only who is paid, who manages it, and whether
 * the agency has added details yet.
 */
async function resolveMemberTab(agencyId: string, consults: boolean): Promise<PayoutsTabResult> {
  const [summary, standing, ownerName, billingIds, agencyHasDetails] = await Promise.all([
    agenciesRepository.getSummaryById(agencyId),
    getAgencyExpertStanding(agencyId),
    resolveAgencyOwnerName(agencyId),
    partyMembershipsRepository.listUserIdsWithCapability(
      'agency',
      agencyId,
      CAPABILITIES.MANAGE_BILLING
    ),
    payoutsRepository.hasPayoutDetails(agencyId),
  ]);

  return {
    viewer: {
      kind: 'member',
      agencyName: summary?.name ?? AGENCY_NAME_FALLBACK,
      ownerName,
      soleManager: billingIds.length === 1,
      agencyHasDetails,
      hasApprovedExpert: standing.approvedCount > 0,
      consults,
    },
    initialPayoutDetails: null,
  };
}

/**
 * The Payouts tab's viewer and its data (ADR-1034). Payout details belong to the agency, and
 * `manage_billing` decides who sees and edits them:
 *
 * - no agency (a legacy profile) → the solo look with no details;
 * - a `manage_billing` holder → the form, `solo` when the agency is an agency of one consultant
 *   and `manager` otherwise, with the details loaded. A manager whose agency has no approved
 *   expert yet is `locked` (BAL-699): they see a note instead of the form;
 * - everyone else → the read-only member note, and the details are never read. `consults` is
 *   false for a member with no expert profile.
 */
export async function resolvePayoutsTab(
  user: { id: string; expertProfileId?: string },
  agencyId: string | null
): Promise<PayoutsTabResult> {
  if (agencyId === null) return SOLO_NO_DETAILS;

  const canManage = await hasCapability(user, CAPABILITIES.MANAGE_BILLING, { agencyId });
  if (canManage) return resolveManagerTab(user, agencyId);
  return resolveMemberTab(agencyId, user.expertProfileId !== undefined);
}
