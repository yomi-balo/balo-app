import { roleIsOwner } from '@balo/shared/authz';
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
  if (FOUNDING_JOIN_METHODS.has(row.joinMethod) && roleIsOwner(row.role)) {
    return { kind: 'founded', at: row.joinedAt };
  }
  return { kind: 'joined', at: row.joinedAt };
}

function standingOf(expert: PartyMemberForSettings['expert']): ExpertStanding | null {
  if (expert === null) return null;
  if (!expert.approved) return { kind: 'applying' };
  const rating = parseRatingAverage(expert.ratingAverage);
  if (rating !== null && expert.ratingCount > 0) {
    return { kind: 'rated', rating, reviewCount: expert.ratingCount };
  }
  return { kind: 'new' };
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
    expert: standingOf(row.expert),
  };
}
