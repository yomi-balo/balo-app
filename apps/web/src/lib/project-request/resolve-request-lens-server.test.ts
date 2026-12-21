import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { ProjectRequestWithRelations } from '@balo/db';
import type { SessionUser } from '@/lib/auth/session';

vi.mock('server-only', () => ({}));

const { mockStanding, mockLoadDelivery, mockHolds } = vi.hoisted(() => ({
  mockStanding: vi.fn(),
  mockLoadDelivery: vi.fn(),
  mockHolds: vi.fn(),
}));
vi.mock('@/lib/authz/engagement', () => ({ deliveringExpertStandingFor: mockStanding }));
vi.mock('./request-delivery', () => ({ loadRequestDelivery: mockLoadDelivery }));
vi.mock('./relationship-delivery', () => ({ holdsRelationshipDelivery: mockHolds }));

import { resolveRequestLens } from './resolve-request-lens-server';

const COMPANY_ID = 'company-1';
const EXPERT_PROFILE_ID = 'expert-1';
const DELIVERY = {
  id: 'eng-1',
  status: 'active',
  expertProfileId: EXPERT_PROFILE_ID,
  deliveringAgencyId: 'agency-a',
  wonRelationshipId: 'rel-1',
};

function request(overrides: Record<string, unknown> = {}): ProjectRequestWithRelations {
  return {
    id: 'req-1',
    companyId: COMPANY_ID,
    status: 'kickoff_approved',
    relationships: [
      {
        id: 'rel-1',
        expertProfileId: EXPERT_PROFILE_ID,
        status: 'accepted',
        invitedAt: new Date(1000),
      },
    ],
    ...overrides,
  } as unknown as ProjectRequestWithRelations;
}

/** A request still before kickoff: no engagement, so the agency arm reads the profile's agency. */
function openRequest(overrides: Record<string, unknown> = {}): ProjectRequestWithRelations {
  return request({ status: 'proposal_submitted', ...overrides });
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
  mockHolds.mockReset();
  mockHolds.mockResolvedValue(false);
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
    expect(mockHolds).not.toHaveBeenCalled();
  });

  it('makes no delivery check for the invited expert', async () => {
    expect((await resolveRequestLens(user(), request()))?.lens).toBe('expert');
    expect(mockHolds).not.toHaveBeenCalled();
  });

  it('returns null for a stranger, who holds no delivery of the won relationship', async () => {
    const stranger = user({ expertProfileId: 'expert-stranger' });
    expect(await resolveRequestLens(stranger, request())).toBeNull();
    expect(mockStanding).not.toHaveBeenCalled();
  });

  it('returns null for a stranger without reading the engagement before kickoff', async () => {
    const stranger = user({ expertProfileId: 'expert-stranger' });
    expect(await resolveRequestLens(stranger, openRequest())).toBeNull();
    expect(mockLoadDelivery).not.toHaveBeenCalled();
  });

  it('does not fall into the agency arm when the delivering expert membership ended', async () => {
    mockStanding.mockResolvedValue('membership_ended');
    mockHolds.mockResolvedValue(true);
    expect(await resolveRequestLens(user(), request())).toBeNull();
    expect(mockHolds).not.toHaveBeenCalled();
  });
});

describe('resolveRequestLens (server) — agency administrator arm', () => {
  const ADMIN_USER = user({ id: 'user-agency-admin', expertProfileId: undefined });

  it('admits a stranger who holds delivery of one relationship as an expert participant', async () => {
    mockHolds.mockResolvedValue(true);
    const ctx = await resolveRequestLens(ADMIN_USER, openRequest());
    expect(ctx).toMatchObject({
      lens: 'expert',
      archetype: 'participant',
      isOwner: false,
      isInvitedExpert: false,
      relationshipId: 'rel-1',
      canSeeContact: true,
    });
    expect(mockHolds).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'user-agency-admin' }),
      expect.objectContaining({ id: 'rel-1', expertProfileId: EXPERT_PROFILE_ID })
    );
  });

  it('reads no engagement before kickoff', async () => {
    mockHolds.mockResolvedValue(true);
    await resolveRequestLens(ADMIN_USER, openRequest());
    expect(mockLoadDelivery).not.toHaveBeenCalled();
    expect(mockStanding).not.toHaveBeenCalled();
  });

  it('never asks about a declined relationship', async () => {
    mockHolds.mockResolvedValue(true);
    const ctx = await resolveRequestLens(
      ADMIN_USER,
      openRequest({
        relationships: [
          { id: 'rel-d', expertProfileId: 'expert-d', status: 'declined', invitedAt: new Date(1) },
        ],
      })
    );
    expect(ctx).toBeNull();
    expect(mockHolds).not.toHaveBeenCalled();
  });

  it('picks the earliest-invited relationship the viewer holds', async () => {
    mockHolds.mockResolvedValue(true);
    const ctx = await resolveRequestLens(
      ADMIN_USER,
      openRequest({
        relationships: [
          { id: 'rel-late', expertProfileId: 'e2', status: 'accepted', invitedAt: new Date(2000) },
          { id: 'rel-early', expertProfileId: 'e1', status: 'accepted', invitedAt: new Date(1000) },
        ],
      })
    );
    expect(ctx?.relationshipId).toBe('rel-early');
  });

  it('skips an earlier relationship the viewer does not hold', async () => {
    mockHolds.mockImplementation(
      async (_user: unknown, rel: { id: string }) => rel.id === 'rel-late'
    );
    const ctx = await resolveRequestLens(
      ADMIN_USER,
      openRequest({
        relationships: [
          { id: 'rel-late', expertProfileId: 'e2', status: 'accepted', invitedAt: new Date(2000) },
          { id: 'rel-early', expertProfileId: 'e1', status: 'accepted', invitedAt: new Date(1000) },
        ],
      })
    );
    expect(ctx?.relationshipId).toBe('rel-late');
  });

  it('breaks an invitedAt tie on relationship id', async () => {
    mockHolds.mockResolvedValue(true);
    const same = new Date(1000);
    const ctx = await resolveRequestLens(
      ADMIN_USER,
      openRequest({
        relationships: [
          { id: 'rel-b', expertProfileId: 'e2', status: 'accepted', invitedAt: same },
          { id: 'rel-a', expertProfileId: 'e1', status: 'accepted', invitedAt: same },
        ],
      })
    );
    expect(ctx?.relationshipId).toBe('rel-a');
  });

  it('returns null when the viewer holds none', async () => {
    expect(await resolveRequestLens(ADMIN_USER, openRequest())).toBeNull();
    expect(mockHolds).toHaveBeenCalledTimes(1);
  });

  it('returns null for a request with no relationships without a delivery check', async () => {
    expect(await resolveRequestLens(ADMIN_USER, openRequest({ relationships: [] }))).toBeNull();
    expect(mockHolds).not.toHaveBeenCalled();
  });
});

describe('resolveRequestLens (server) — relationship hint', () => {
  const ADMIN_USER = user({ id: 'user-agency-admin', expertProfileId: undefined });
  const TWO_RELATIONSHIPS = {
    relationships: [
      { id: 'rel-early', expertProfileId: 'e1', status: 'accepted', invitedAt: new Date(1000) },
      { id: 'rel-late', expertProfileId: 'e2', status: 'accepted', invitedAt: new Date(2000) },
    ],
  };
  const holdsOnly =
    (...ids: string[]) =>
    async (_user: unknown, rel: { id: string }): Promise<boolean> =>
      ids.includes(rel.id);

  it('resolves the hinted relationship when two are held, not the earliest', async () => {
    mockHolds.mockResolvedValue(true);
    const ctx = await resolveRequestLens(ADMIN_USER, openRequest(TWO_RELATIONSHIPS), {
      relationshipId: 'rel-late',
    });
    expect(ctx?.relationshipId).toBe('rel-late');
    expect(mockHolds).toHaveBeenCalledTimes(1);
  });

  it('returns null when the hinted relationship is not held, even if another is', async () => {
    mockHolds.mockImplementation(holdsOnly('rel-early'));
    const ctx = await resolveRequestLens(ADMIN_USER, openRequest(TWO_RELATIONSHIPS), {
      relationshipId: 'rel-late',
    });
    expect(ctx).toBeNull();
  });

  it('returns null without a capability call for a hint that is not on the request', async () => {
    mockHolds.mockResolvedValue(true);
    const ctx = await resolveRequestLens(ADMIN_USER, openRequest(TWO_RELATIONSHIPS), {
      relationshipId: 'rel-elsewhere',
    });
    expect(ctx).toBeNull();
    expect(mockHolds).not.toHaveBeenCalled();
  });

  it('returns null without a capability call for a declined hinted relationship', async () => {
    mockHolds.mockResolvedValue(true);
    const ctx = await resolveRequestLens(
      ADMIN_USER,
      openRequest({
        relationships: [
          { id: 'rel-d', expertProfileId: 'e-d', status: 'declined', invitedAt: new Date(1) },
        ],
      }),
      { relationshipId: 'rel-d' }
    );
    expect(ctx).toBeNull();
    expect(mockHolds).not.toHaveBeenCalled();
  });

  describe('invited expert addressing a teammate', () => {
    const TEAMMATES = {
      relationships: [
        {
          id: 'rel-own',
          expertProfileId: EXPERT_PROFILE_ID,
          status: 'accepted',
          invitedAt: new Date(1000),
        },
        {
          id: 'rel-mate',
          expertProfileId: 'e-mate',
          status: 'accepted',
          invitedAt: new Date(2000),
        },
      ],
    };

    it('returns the agency context for a held teammate hint', async () => {
      mockHolds.mockImplementation(holdsOnly('rel-mate'));
      const ctx = await resolveRequestLens(user(), openRequest(TEAMMATES), {
        relationshipId: 'rel-mate',
      });
      expect(ctx).toMatchObject({
        lens: 'expert',
        isInvitedExpert: false,
        relationshipId: 'rel-mate',
      });
    });

    it('keeps their own context for an unheld teammate hint', async () => {
      const ctx = await resolveRequestLens(user(), openRequest(TEAMMATES), {
        relationshipId: 'rel-mate',
      });
      expect(ctx).toMatchObject({ isInvitedExpert: true, relationshipId: 'rel-own' });
    });

    it('makes no capability call when the hint is their own relationship', async () => {
      const ctx = await resolveRequestLens(user(), request(TEAMMATES), {
        relationshipId: 'rel-own',
      });
      expect(ctx).toMatchObject({ isInvitedExpert: true, relationshipId: 'rel-own' });
      expect(mockHolds).not.toHaveBeenCalled();
    });

    it('does not re-admit a delivering expert whose membership ended on their own relationship', async () => {
      mockStanding.mockResolvedValue('membership_ended');
      mockHolds.mockResolvedValue(true);
      const ctx = await resolveRequestLens(user(), request(TEAMMATES), {
        relationshipId: 'rel-own',
      });
      expect(ctx).toBeNull();
      expect(mockHolds).not.toHaveBeenCalled();
    });

    it('still applies the membership_ended standing when the teammate hint is unheld', async () => {
      mockStanding.mockResolvedValue('membership_ended');
      const ctx = await resolveRequestLens(user(), request(TEAMMATES), {
        relationshipId: 'rel-mate',
      });
      expect(ctx).toBeNull();
    });
  });

  it.each([
    ['the owning company', user({ companyId: COMPANY_ID, expertProfileId: undefined }), 'client'],
    ['a platform admin', user({ platformRole: 'admin' }), 'admin'],
  ])('makes no capability call for %s with a hint', async (_label, viewer, lens) => {
    mockHolds.mockResolvedValue(true);
    const ctx = await resolveRequestLens(viewer, openRequest(), { relationshipId: 'rel-1' });
    expect(ctx?.lens).toBe(lens);
    expect(mockHolds).not.toHaveBeenCalled();
  });
});

describe('resolveRequestLens (server) — agency arm after kickoff', () => {
  const ADMIN_USER = user({ id: 'user-agency-admin', expertProfileId: undefined });
  const WON = {
    id: 'rel-1',
    expertProfileId: EXPERT_PROFILE_ID,
    status: 'accepted',
    invitedAt: new Date(1000),
  };
  const LOSER = {
    id: 'rel-2',
    expertProfileId: 'e-loser',
    status: 'invited',
    invitedAt: new Date(500),
  };

  it("asks about the engagement's pinned agency, not the profile's", async () => {
    mockHolds.mockResolvedValue(true);
    const ctx = await resolveRequestLens(ADMIN_USER, request());
    expect(ctx).toMatchObject({ lens: 'expert', isInvitedExpert: false, relationshipId: 'rel-1' });
    expect(mockHolds).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'user-agency-admin' }),
      expect.objectContaining({ id: 'rel-1' }),
      { from: 'engagement', engagementId: 'eng-1', deliveringAgencyId: 'agency-a' }
    );
  });

  it("admits the pinned agency's administrator while the delivering expert's membership has ended (BAL-700)", async () => {
    mockStanding.mockResolvedValue('membership_ended');
    mockHolds.mockResolvedValue(true);
    const ctx = await resolveRequestLens(ADMIN_USER, request());
    expect(ctx).toMatchObject({ lens: 'expert', isInvitedExpert: false, relationshipId: 'rel-1' });
    expect(mockHolds).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'user-agency-admin' }),
      expect.objectContaining({ id: 'rel-1' }),
      { from: 'engagement', engagementId: 'eng-1', deliveringAgencyId: 'agency-a' }
    );
    expect(mockStanding).not.toHaveBeenCalled();
  });

  it('passes a null pin through, so an engagement pinned to no agency admits no administrator', async () => {
    mockLoadDelivery.mockResolvedValue({ ...DELIVERY, deliveringAgencyId: null });
    mockHolds.mockResolvedValue(false);
    expect(await resolveRequestLens(ADMIN_USER, request())).toBeNull();
    expect(mockHolds).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      expect.objectContaining({ from: 'engagement', deliveringAgencyId: null })
    );
  });

  it('admits nobody when no engagement exists yet', async () => {
    mockLoadDelivery.mockResolvedValue(undefined);
    mockHolds.mockResolvedValue(true);
    expect(await resolveRequestLens(ADMIN_USER, request())).toBeNull();
    expect(mockHolds).not.toHaveBeenCalled();
  });

  it('evaluates only the won expert relationship, never a losing one', async () => {
    mockHolds.mockResolvedValue(true);
    const ctx = await resolveRequestLens(ADMIN_USER, request({ relationships: [LOSER, WON] }));
    expect(ctx?.relationshipId).toBe('rel-1');
    expect(mockHolds).toHaveBeenCalledTimes(1);
  });

  it('admits nobody through a losing relationship when the won one is not on the request', async () => {
    mockHolds.mockResolvedValue(true);
    expect(await resolveRequestLens(ADMIN_USER, request({ relationships: [LOSER] }))).toBeNull();
    expect(mockHolds).not.toHaveBeenCalled();
  });

  it('refuses a hint that names a losing relationship', async () => {
    mockHolds.mockResolvedValue(true);
    const ctx = await resolveRequestLens(ADMIN_USER, request({ relationships: [LOSER, WON] }), {
      relationshipId: 'rel-2',
    });
    expect(ctx).toBeNull();
    expect(mockHolds).not.toHaveBeenCalled();
  });

  it('lets an invited teammate cover the won relationship through the pinned agency', async () => {
    mockHolds.mockResolvedValue(true);
    const teammate = user({ expertProfileId: 'e-mate' });
    const ctx = await resolveRequestLens(
      teammate,
      request({
        relationships: [
          WON,
          { id: 'rel-mate', expertProfileId: 'e-mate', status: 'accepted', invitedAt: new Date(2) },
        ],
      }),
      { relationshipId: 'rel-1' }
    );
    expect(ctx).toMatchObject({ isInvitedExpert: false, relationshipId: 'rel-1' });
    expect(mockHolds).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ id: 'rel-1' }),
      expect.objectContaining({ from: 'engagement', deliveringAgencyId: 'agency-a' })
    );
  });
});

describe('resolveRequestLens (server) — after an expert handover (BAL-702)', () => {
  const NEW_EXPERT_PROFILE_ID = 'expert-new';
  const HANDED_OVER = { ...DELIVERY, expertProfileId: NEW_EXPERT_PROFILE_ID };
  const WON = {
    id: 'rel-1',
    expertProfileId: EXPERT_PROFILE_ID,
    status: 'accepted',
    invitedAt: new Date(1000),
  };
  const LOSER = {
    id: 'rel-2',
    expertProfileId: 'e-loser',
    status: 'invited',
    invitedAt: new Date(500),
  };
  const NEW_EXPERT = user({ id: 'user-new', expertProfileId: NEW_EXPERT_PROFILE_ID });
  const FORMER_EXPERT = user({ id: 'user-former', expertProfileId: EXPERT_PROFILE_ID });

  beforeEach(() => {
    mockLoadDelivery.mockResolvedValue(HANDED_OVER);
  });

  it("admits the engagement's current expert on the won relationship as the invited expert", async () => {
    const ctx = await resolveRequestLens(NEW_EXPERT, request({ relationships: [WON] }));
    expect(ctx).toMatchObject({
      lens: 'expert',
      archetype: 'participant',
      isInvitedExpert: true,
      relationshipId: 'rel-1',
      canSeeContact: true,
    });
    expect(mockStanding).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'user-new' }),
      {
        expertProfileId: NEW_EXPERT_PROFILE_ID,
        agency: { from: 'engagement', deliveringAgencyId: 'agency-a' },
      },
      { engagementId: 'eng-1', surface: 'request_lens' }
    );
    expect(mockHolds).not.toHaveBeenCalled();
  });

  it('returns null for the current expert whose membership of the delivering agency ended', async () => {
    mockStanding.mockResolvedValue('membership_ended');
    mockHolds.mockResolvedValue(true);
    expect(await resolveRequestLens(NEW_EXPERT, request({ relationships: [WON] }))).toBeNull();
    expect(mockHolds).not.toHaveBeenCalled();
  });

  it('admits the current expert even when they hint at the won relationship', async () => {
    const ctx = await resolveRequestLens(NEW_EXPERT, request({ relationships: [WON] }), {
      relationshipId: 'rel-1',
    });
    expect(ctx).toMatchObject({ isInvitedExpert: true, relationshipId: 'rel-1' });
  });

  it('admits a pinned-agency administrator on the won relationship, evaluated as the current expert', async () => {
    mockHolds.mockResolvedValue(true);
    const admin = user({ id: 'user-agency-admin', expertProfileId: undefined });
    const ctx = await resolveRequestLens(admin, request({ relationships: [WON] }));
    expect(ctx).toMatchObject({ lens: 'expert', isInvitedExpert: false, relationshipId: 'rel-1' });
    expect(mockHolds).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'user-agency-admin' }),
      { id: 'rel-1', expertProfileId: NEW_EXPERT_PROFILE_ID },
      { from: 'engagement', engagementId: 'eng-1', deliveringAgencyId: 'agency-a' }
    );
  });

  it('strips the former expert of their lens on the won relationship', async () => {
    expect(await resolveRequestLens(FORMER_EXPERT, request({ relationships: [WON] }))).toBeNull();
    expect(mockStanding).not.toHaveBeenCalled();
  });

  it('lets the former expert back in through the agency arm only when they hold delivery', async () => {
    mockHolds.mockResolvedValue(true);
    const ctx = await resolveRequestLens(FORMER_EXPERT, request({ relationships: [WON] }));
    expect(ctx).toMatchObject({ isInvitedExpert: false, relationshipId: 'rel-1' });
  });

  it('keeps a losing candidate on their own relationship', async () => {
    mockStanding.mockResolvedValue('not_delivering_expert');
    const loser = user({ id: 'user-loser', expertProfileId: 'e-loser' });
    const ctx = await resolveRequestLens(loser, request({ relationships: [WON, LOSER] }));
    expect(ctx).toMatchObject({ lens: 'expert', isInvitedExpert: true, relationshipId: 'rel-2' });
  });

  it('falls back to matching the engagement expert when the won relationship id is null', async () => {
    mockLoadDelivery.mockResolvedValue({ ...DELIVERY, wonRelationshipId: null });
    mockHolds.mockResolvedValue(true);
    const admin = user({ id: 'user-agency-admin', expertProfileId: undefined });
    const ctx = await resolveRequestLens(admin, request({ relationships: [LOSER, WON] }));
    expect(ctx?.relationshipId).toBe('rel-1');
  });

  it('keeps the own-relationship lens of the delivering expert when no won relationship id exists', async () => {
    mockLoadDelivery.mockResolvedValue({ ...DELIVERY, wonRelationshipId: null });
    const ctx = await resolveRequestLens(user(), request({ relationships: [WON] }));
    expect(ctx).toMatchObject({ isInvitedExpert: true, relationshipId: 'rel-1' });
  });
});
