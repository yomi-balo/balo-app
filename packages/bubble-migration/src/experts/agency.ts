import type { LandedRecord } from '../contract';
import type { Source } from './plan';

type Claims = Map<string, string[]>;

function claim(claims: Claims, profile: unknown, agency: string): void {
  if (typeof profile !== 'string' || !profile) return;
  const ids = claims.get(profile) ?? [];
  ids.push(agency);
  claims.set(profile, ids);
}

function checkRoster(
  agency: LandedRecord['payload'] | undefined,
  users: Set<string>,
  listed: boolean,
  issues: string[]
): void {
  if (!agency) issues.push('agency_missing');
  else {
    const approval = agency['Application: Status'];
    if (typeof approval !== 'string' || approval.trim().toLowerCase() !== 'approved')
      issues.push('agency_approval_unverified');
    if (!listed) issues.push('agency_roster_link_missing');
    if (typeof agency.Admin !== 'string' || !users.has(agency.Admin))
      issues.push('agency_admin_unresolved');
  }
}

// Bubble links are evidence about affiliation. Only the target can attest to a live
// membership. Admin, signup intent, email domains and application state grant no role.
export function agencyEvidence(source: Source) {
  const agencies = new Map(source.agencies.map((row) => [row.bubbleId, row.payload]));
  const users = new Set(source.users.map((row) => row.bubbleId));
  const rosters: Claims = new Map();
  const applications: Claims = new Map();
  for (const { bubbleId, payload } of source.agencies) {
    const profiles = payload['Expert Profiles'];
    if (Array.isArray(profiles)) {
      for (const profile of profiles) claim(rosters, profile, bubbleId);
    }
  }
  for (const { payload } of source.applications) {
    if (payload.Agency != null) {
      claim(applications, payload.Expert, typeof payload.Agency === 'string' ? payload.Agency : '');
    }
  }

  return (profile: LandedRecord, user: LandedRecord['payload'], agencyId: string): string[] => {
    const issues: string[] = [];
    const roster = rosters.get(profile.bubbleId) ?? [];
    const applied = applications.get(profile.bubbleId) ?? [];
    if (profile.payload.Agency != null && profile.payload.Agency !== agencyId)
      issues.push('agency_reference_invalid');
    if (user.Agency != null && user.Agency !== agencyId) issues.push('agency_user_conflict');
    if (applied.some((id) => !id || id !== agencyId)) issues.push('agency_application_conflict');
    if (roster.length > 1 || roster.some((id) => id !== agencyId))
      issues.push('agency_roster_conflict');
    if (!agencyId) return issues;

    if (!user.Agency) issues.push('agency_user_link_missing');
    checkRoster(agencies.get(agencyId), users, roster.includes(agencyId), issues);
    // No shared agency import or independently attested membership manifest exists.
    issues.push('needs_mapped_agency_membership');
    return issues;
  };
}
