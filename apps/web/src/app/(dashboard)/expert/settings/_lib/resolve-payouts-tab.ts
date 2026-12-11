import 'server-only';

import {
  agenciesRepository,
  partyMembershipsRepository,
  payoutsRepository,
  usersRepository,
  type BeneficiaryStatus,
  type ExpertPayoutDetails,
} from '@balo/db';
import { isSoloAgency } from '@balo/shared/parties';
import { hasCapability, CAPABILITIES } from '@/lib/authz';
import type { PayoutDetailsSummary } from '../_components/payouts-tab';
import { DEFAULT_PAYOUTS_VIEWER, type PayoutsViewer } from '../_types/payouts-viewer';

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
  const [summary, details, agencyRole] = await Promise.all([
    agenciesRepository.getSummaryById(agencyId),
    payoutsRepository.findByAgencyId(agencyId),
    partyMembershipsRepository.getMemberRole('agency', agencyId, user.id),
  ]);
  const initialPayoutDetails = toSummary(details);
  const role = agencyRole ?? null;

  if (summary === undefined || isSoloAgency(summary.memberCount)) {
    return { viewer: { kind: 'solo', agencyRole: role }, initialPayoutDetails };
  }
  return {
    viewer: { kind: 'manager', agencyName: summary.name, agencyRole: role },
    initialPayoutDetails,
  };
}

async function resolveOwnerName(ownerUserId: string | undefined): Promise<string | null> {
  if (ownerUserId === undefined) return null;
  const owner = await usersRepository.findById(ownerUserId);
  const name = [owner?.firstName, owner?.lastName].filter(Boolean).join(' ');
  return name === '' ? null : name;
}

/**
 * A member never loads the agency's bank details: `findByAgencyId` is not called, so nothing
 * sensitive can reach the page props. They get only who is paid, who manages it, and whether
 * the agency has added details yet.
 */
async function resolveMemberTab(agencyId: string): Promise<PayoutsTabResult> {
  const [summary, ownerIds, billingIds, agencyHasDetails] = await Promise.all([
    agenciesRepository.getSummaryById(agencyId),
    partyMembershipsRepository.listUserIdsWithCapability(
      'agency',
      agencyId,
      CAPABILITIES.MANAGE_ORG
    ),
    partyMembershipsRepository.listUserIdsWithCapability(
      'agency',
      agencyId,
      CAPABILITIES.MANAGE_BILLING
    ),
    payoutsRepository.hasPayoutDetails(agencyId),
  ]);
  const [ownerUserId] = ownerIds;
  const ownerName = await resolveOwnerName(ownerUserId);

  return {
    viewer: {
      kind: 'member',
      agencyName: summary?.name ?? AGENCY_NAME_FALLBACK,
      ownerName,
      soleManager: billingIds.length === 1,
      agencyHasDetails,
    },
    initialPayoutDetails: null,
  };
}

/**
 * The Payouts tab's viewer and its data (ADR-1034). Payout details belong to the agency, and
 * `manage_billing` decides who sees and edits them:
 *
 * - no agency (a legacy profile) → the solo look with no details;
 * - a `manage_billing` holder → the form, `solo` when the agency has one member and `manager`
 *   otherwise, with the details loaded;
 * - everyone else → the read-only member note, and the details are never read.
 */
export async function resolvePayoutsTab(
  user: { id: string },
  agencyId: string | null
): Promise<PayoutsTabResult> {
  if (agencyId === null) return SOLO_NO_DETAILS;

  const canManage = await hasCapability(user, CAPABILITIES.MANAGE_BILLING, { agencyId });
  if (canManage) return resolveManagerTab(user, agencyId);
  return resolveMemberTab(agencyId);
}
