import type { ExpertIdentitySnapshot } from '@balo/db';
import type { ExpertIdentityPageDto } from './expert-identity-types';

/** Test-only builders for the staff expert-identity page; nothing in the app imports this. */

export const PROFILE_ID = '11111111-1111-4111-8111-111111111111';
export const OWNER_ID = '22222222-2222-4222-8222-222222222222';
export const TARGET_ID = '33333333-3333-4333-8333-333333333333';
export const AGENCY_ID = '44444444-4444-4444-8444-444444444444';
export const AUDIT_ID = '55555555-5555-4555-8555-555555555555';

export function makeDto(overrides: Partial<ExpertIdentityPageDto> = {}): ExpertIdentityPageDto {
  return {
    expertProfileId: PROFILE_ID,
    state: 'dormant',
    name: 'Maya Chen',
    firstName: 'Maya',
    username: 'maya-chen',
    ownerEmail: 'maya@cloudpeak.io',
    approved: true,
    applicationStatus: 'approved',
    approvedAt: '2026-03-04T00:00:00.000Z',
    ratingAverage: '4.8',
    ratingCount: 12,
    agencyDepartedAt: '2026-12-02T00:00:00.000Z',
    currentAgencyName: null,
    departure: {
      agencyName: 'CloudPeak',
      endedAt: '2026-12-02T00:00:00.000Z',
      how: 'removed',
      actorName: 'Jo Park',
      loginRetired: true,
    },
    liveWork: { cases: 2, projects: 1 },
    openProposal: false,
    ownerSuspended: false,
    finishable: false,
    putBack: 'available',
    lastReattach: null,
    ...overrides,
  };
}

export function makeSnapshot(
  overrides: {
    profile?: Partial<ExpertIdentitySnapshot['profile']>;
    owner?: Partial<ExpertIdentitySnapshot['owner']>;
    departure?: ExpertIdentitySnapshot['departure'];
    liveWork?: ExpertIdentitySnapshot['liveWork'];
    openProposal?: boolean;
    lastReattach?: ExpertIdentitySnapshot['lastReattach'];
  } = {}
): ExpertIdentitySnapshot {
  return {
    profile: {
      id: PROFILE_ID,
      verticalId: 'vertical-1',
      username: 'maya-chen',
      applicationStatus: 'approved',
      approvedAt: new Date('2026-03-04T00:00:00.000Z'),
      agencyId: null,
      agencyName: null,
      agencyDepartedAt: new Date('2026-12-02T00:00:00.000Z'),
      ratingAverage: 4.8,
      ratingCount: 12,
      ...overrides.profile,
    },
    owner: {
      userId: OWNER_ID,
      email: 'maya@cloudpeak.io',
      firstName: 'Maya',
      lastName: 'Chen',
      status: 'inactive',
      ...overrides.owner,
    },
    departure:
      overrides.departure === undefined
        ? {
            membershipId: 'membership-1',
            agencyId: AGENCY_ID,
            agencyName: 'CloudPeak',
            userId: OWNER_ID,
            endedAt: new Date('2026-12-02T00:00:00.000Z'),
            joinMethod: 'invite',
            how: 'removed',
            actorUserId: 'actor-1',
            actorFirstName: 'Jo',
            actorLastName: 'Park',
            loginRetired: true,
          }
        : overrides.departure,
    liveWork: overrides.liveWork ?? { cases: 2, projects: 1 },
    openProposal: overrides.openProposal ?? false,
    lastReattach: overrides.lastReattach ?? null,
  };
}
