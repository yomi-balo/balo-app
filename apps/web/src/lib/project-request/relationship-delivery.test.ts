import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('server-only', () => ({}));

const mockFindProfile = vi.fn();
const mockGetMemberRole = vi.fn();
vi.mock('@balo/db', () => ({
  engagementsRepository: { findById: vi.fn() },
  expertsRepository: { findProfileById: (...a: unknown[]) => mockFindProfile(...a) },
  partyMembershipsRepository: { getMemberRole: (...a: unknown[]) => mockGetMemberRole(...a) },
}));

import { holdsRelationshipDelivery } from './relationship-delivery';
import { log } from '@/lib/logging';

const PROFILE_ID = 'p0000000-0000-4000-8000-000000000002';
const AGENCY_ID = 'a0000000-0000-4000-8000-000000000003';
const EXPERT_USER_ID = 'u0000000-0000-4000-8000-000000000004';
const OTHER_USER_ID = 'u0000000-0000-4000-8000-000000000005';
const RELATIONSHIP = { id: 'r0000000-0000-4000-8000-000000000006', expertProfileId: PROFILE_ID };

function seedProfile(agencyId: string | null): void {
  mockFindProfile.mockResolvedValue({ userId: EXPERT_USER_ID, agencyId });
}

beforeEach(() => {
  vi.clearAllMocks();
  seedProfile(AGENCY_ID);
  mockGetMemberRole.mockResolvedValue(undefined);
});

describe('holdsRelationshipDelivery', () => {
  it('holds for an independent delivering expert without an agency lookup', async () => {
    seedProfile(null);
    expect(await holdsRelationshipDelivery({ id: EXPERT_USER_ID }, RELATIONSHIP)).toBe(true);
    expect(mockGetMemberRole).not.toHaveBeenCalled();
  });

  it('holds for the delivering expert with a live agency membership', async () => {
    mockGetMemberRole.mockResolvedValue('expert');
    expect(await holdsRelationshipDelivery({ id: EXPERT_USER_ID }, RELATIONSHIP)).toBe(true);
    expect(mockGetMemberRole).toHaveBeenCalledWith('agency', AGENCY_ID, EXPERT_USER_ID);
  });

  it('refuses the delivering expert whose agency membership ended', async () => {
    mockGetMemberRole.mockResolvedValue(undefined);
    expect(await holdsRelationshipDelivery({ id: EXPERT_USER_ID }, RELATIONSHIP)).toBe(false);
  });

  it.each([
    ['owner', true],
    ['admin', true],
    ['expert', false],
  ])('agency role %s who is not the delivering expert → %s', async (role, expected) => {
    mockGetMemberRole.mockResolvedValue(role);
    expect(await holdsRelationshipDelivery({ id: OTHER_USER_ID }, RELATIONSHIP)).toBe(expected);
    expect(mockGetMemberRole).toHaveBeenCalledWith('agency', AGENCY_ID, OTHER_USER_ID);
  });

  it('refuses a non-member of the agency', async () => {
    expect(await holdsRelationshipDelivery({ id: OTHER_USER_ID }, RELATIONSHIP)).toBe(false);
  });

  it('refuses when the expert profile is missing and logs the relationship context', async () => {
    mockFindProfile.mockResolvedValue(undefined);
    expect(await holdsRelationshipDelivery({ id: EXPERT_USER_ID }, RELATIONSHIP)).toBe(false);
    expect(log.warn).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({
        contextType: 'request_interaction',
        contextId: RELATIONSHIP.id,
        actorId: EXPERT_USER_ID,
      })
    );
  });

  describe('with the engagement as the agency source', () => {
    const pinned = (deliveringAgencyId: string | null) =>
      ({ from: 'engagement', engagementId: 'eng-1', deliveringAgencyId }) as const;

    it('refuses a current-agency administrator when the engagement is pinned to no agency', async () => {
      mockGetMemberRole.mockResolvedValue('admin');
      expect(
        await holdsRelationshipDelivery({ id: OTHER_USER_ID }, RELATIONSHIP, pinned(null))
      ).toBe(false);
    });

    it('admits an administrator of the agency the engagement pinned', async () => {
      mockGetMemberRole.mockResolvedValue('admin');
      expect(
        await holdsRelationshipDelivery({ id: OTHER_USER_ID }, RELATIONSHIP, pinned(AGENCY_ID))
      ).toBe(true);
      expect(mockGetMemberRole).toHaveBeenCalledWith('agency', AGENCY_ID, OTHER_USER_ID);
    });

    it('looks the membership up in the pinned agency, not the profile current one', async () => {
      seedProfile('a0000000-0000-4000-8000-0000000000ff');
      mockGetMemberRole.mockResolvedValue('owner');
      await holdsRelationshipDelivery({ id: OTHER_USER_ID }, RELATIONSHIP, pinned(AGENCY_ID));
      expect(mockGetMemberRole).toHaveBeenCalledWith('agency', AGENCY_ID, OTHER_USER_ID);
      expect(mockGetMemberRole).not.toHaveBeenCalledWith(
        'agency',
        'a0000000-0000-4000-8000-0000000000ff',
        expect.anything()
      );
    });

    it('refuses the delivering expert whose membership of the pinned agency ended', async () => {
      expect(
        await holdsRelationshipDelivery({ id: EXPERT_USER_ID }, RELATIONSHIP, pinned(AGENCY_ID))
      ).toBe(false);
    });
  });
});
