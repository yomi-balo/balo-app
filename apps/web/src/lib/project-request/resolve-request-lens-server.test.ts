import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { ProjectRequestWithRelations } from '@balo/db';
import type { SessionUser } from '@/lib/auth/session';

vi.mock('server-only', () => ({}));

const { mockStanding, mockLoadDelivery } = vi.hoisted(() => ({
  mockStanding: vi.fn(),
  mockLoadDelivery: vi.fn(),
}));
vi.mock('@/lib/authz/engagement', () => ({ deliveringExpertStandingFor: mockStanding }));
vi.mock('./request-delivery', () => ({ loadRequestDelivery: mockLoadDelivery }));

import { resolveRequestLens } from './resolve-request-lens-server';

const COMPANY_ID = 'company-1';
const EXPERT_PROFILE_ID = 'expert-1';
const DELIVERY = {
  id: 'eng-1',
  status: 'active',
  expertProfileId: EXPERT_PROFILE_ID,
  deliveringAgencyId: 'agency-a',
};

function request(overrides: Record<string, unknown> = {}): ProjectRequestWithRelations {
  return {
    id: 'req-1',
    companyId: COMPANY_ID,
    status: 'kickoff_approved',
    relationships: [{ id: 'rel-1', expertProfileId: EXPERT_PROFILE_ID, status: 'accepted' }],
    ...overrides,
  } as unknown as ProjectRequestWithRelations;
}

function user(overrides: Partial<SessionUser> = {}): SessionUser {
  return {
    id: 'user-expert',
    email: 'x@example.com',
    firstName: 'X',
    lastName: 'Y',
    avatarUrl: null,
    activeMode: 'expert',
    onboardingCompleted: true,
    platformRole: 'user',
    companyId: 'company-other',
    companyName: 'Other Co',
    companyRole: 'owner',
    expertProfileId: EXPERT_PROFILE_ID,
    ...overrides,
  };
}

beforeEach(() => {
  mockStanding.mockReset();
  mockLoadDelivery.mockReset();
  mockLoadDelivery.mockResolvedValue(DELIVERY);
  mockStanding.mockResolvedValue('holds');
});

describe('resolveRequestLens (server)', () => {
  it('admits the won expert while their standing holds', async () => {
    const ctx = await resolveRequestLens(user(), request());
    expect(ctx?.lens).toBe('expert');
    expect(mockStanding).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'user-expert' }),
      {
        expertProfileId: EXPERT_PROFILE_ID,
        agency: { from: 'engagement', deliveringAgencyId: 'agency-a' },
      },
      { engagementId: 'eng-1', surface: 'request_lens' }
    );
  });

  it('returns null for the won expert whose membership of the delivering agency ended', async () => {
    mockStanding.mockResolvedValue('membership_ended');
    expect(await resolveRequestLens(user(), request())).toBeNull();
  });

  it('keeps a losing candidate (not the delivering expert) on the expert lens', async () => {
    mockStanding.mockResolvedValue('not_delivering_expert');
    expect((await resolveRequestLens(user(), request()))?.lens).toBe('expert');
  });

  it('is unchanged before an engagement exists, even though the request is kicked off', async () => {
    mockLoadDelivery.mockResolvedValue(undefined);
    expect((await resolveRequestLens(user(), request()))?.lens).toBe('expert');
    expect(mockStanding).not.toHaveBeenCalled();
  });

  it('reads no engagement before kickoff', async () => {
    expect(
      (await resolveRequestLens(user(), request({ status: 'proposal_submitted' })))?.lens
    ).toBe('expert');
    expect(mockLoadDelivery).not.toHaveBeenCalled();
  });

  it.each([
    ['the owning company', user({ companyId: COMPANY_ID, expertProfileId: undefined }), 'client'],
    ['a platform admin', user({ platformRole: 'admin' }), 'admin'],
  ])('reads nothing for %s', async (_label, viewer, lens) => {
    expect((await resolveRequestLens(viewer, request()))?.lens).toBe(lens);
    expect(mockLoadDelivery).not.toHaveBeenCalled();
    expect(mockStanding).not.toHaveBeenCalled();
  });

  it('returns null for a stranger without reading', async () => {
    const stranger = user({ expertProfileId: 'expert-stranger' });
    expect(await resolveRequestLens(stranger, request())).toBeNull();
    expect(mockLoadDelivery).not.toHaveBeenCalled();
  });
});
