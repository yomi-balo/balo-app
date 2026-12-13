import { roleIsOwner } from '@balo/shared/authz';
import { deriveSessionEstimate } from '@balo/shared/credit';
import { parseRatingAverage } from '@balo/shared/reviews';
import type { PartyMemberForSettings } from '@balo/db';
import type { ExpertStanding, MemberOrigin, TeamMemberView } from './types';

/** Joined members whose seat was created by the party itself, not by anyone's approval. */
const FOUNDING_JOIN_METHODS: ReadonlySet<PartyMemberForSettings['joinMethod']> = new Set([
  'owner',
  'personal_workspace',
]);

function fullName(first: string | null, last: string | null): string {
  return [first, last]
    .map((part) => part?.trim() ?? '')
    .filter((part) => part.length > 0)
    .join(' ');
}

function originOf(row: PartyMemberForSettings): MemberOrigin {
  const approverName = row.approval
    ? fullName(row.approval.approverFirstName, row.approval.approverLastName)
    : '';
  if (row.approval && approverName.length > 0) {
    return { kind: 'approved', at: row.approval.approvedAt, byName: approverName };
  }
  const inviterName = row.invitedBy
    ? fullName(row.invitedBy.firstName, row.invitedBy.lastName)
    : '';
  if (row.joinMethod === 'invite' && inviterName.length > 0) {
    return { kind: 'invited', at: row.joinedAt, byName: inviterName };
  }
  if (FOUNDING_JOIN_METHODS.has(row.joinMethod) && roleIsOwner(row.role)) {
    return { kind: 'founded', at: row.joinedAt };
  }
  return { kind: 'joined', at: row.joinedAt };
}

/**
 * A member with no expert profile at all shows "Doesn't consult". Otherwise `approved` shows the
 * rating (or "New to Balo"); `submitted`/`under_review` show an application in progress; `draft`
 * and `rejected` show nothing, so a decline is never revealed to teammates.
 */
function standingOf(row: PartyMemberForSettings): ExpertStanding | null {
  if (row.hasExpertProfile === false) return { kind: 'not_consulting' };
  const { expert } = row;
  if (expert === null) return null;
  switch (expert.applicationStatus) {
    case 'approved': {
      const rating = parseRatingAverage(expert.ratingAverage);
      if (rating !== null && expert.ratingCount > 0) {
        return { kind: 'rated', rating, reviewCount: expert.ratingCount };
      }
      return { kind: 'new' };
    }
    case 'submitted':
    case 'under_review':
      return { kind: 'applying' };
    default:
      return null;
  }
}

/** Project a repository row into the client-safe card view. Pure. */
export function toTeamMemberView(row: PartyMemberForSettings): TeamMemberView {
  const name = fullName(row.firstName, row.lastName);
  return {
    userId: row.userId,
    name: name.length > 0 ? name : row.email,
    email: row.email,
    avatarUrl: row.avatarUrl,
    role: row.role,
    origin: originOf(row),
    expert: standingOf(row),
  };
}

/**
 * Each approved teammate's client per-minute rate (AUD minor units, the Balo fee applied here on
 * the server), keyed by user id. A teammate whose profile is not approved, or who has set no
 * positive rate, is absent. Pure; the raw expert rate stays in this function.
 */
export function toClientRates(rows: readonly PartyMemberForSettings[]): Record<string, number> {
  const rates: Record<string, number> = {};
  for (const row of rows) {
    const expert = row.expert;
    if (expert?.applicationStatus !== 'approved') continue;
    if (expert.rateCents === null || expert.rateCents <= 0) continue;
    rates[row.userId] = deriveSessionEstimate({
      expertRateMinorPerMinute: expert.rateCents,
      estimatedMinutes: 0,
    }).clientRateMinorPerMinute;
  }
  return rates;
}
