import { describe, it, expect, vi, beforeEach } from 'vitest';

const mocks = vi.hoisted(() => ({
  findInvite: vi.fn(),
  findCompanyName: vi.fn(),
  findUser: vi.fn(),
  getMemberRole: vi.fn(),
  loadEligibility: vi.fn(),
  getJoinSettings: vi.fn(),
}));

vi.mock('@balo/db', () => ({
  partyInvitesRepository: {
    findById: mocks.findInvite,
    joinRoleOf: (row: { grantsRole?: string }) => (row.grantsRole === 'owner' ? 'owner' : 'member'),
  },
  companiesRepository: { findNameById: mocks.findCompanyName },
  usersRepository: { findById: mocks.findUser },
  partyMembershipsRepository: {
    getMemberRole: mocks.getMemberRole,
    getPartyJoinSettings: mocks.getJoinSettings,
  },
}));
vi.mock('./eligibility', () => ({ loadInviteEligibility: mocks.loadEligibility }));

import { evaluateInvite } from './evaluate-invite';

const USER_ID = '11111111-1111-4111-8111-111111111111';
const PARTY_ID = '22222222-2222-4222-8222-222222222222';
const INVITE_ID = '33333333-3333-4333-8333-333333333333';
const NOW = new Date();
const DAY_MS = 86_400_000;

function invite(over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: INVITE_ID,
    partyType: 'company',
    partyId: PARTY_ID,
    email: 'dana@northwind.com',
    acceptedAt: null,
    sendCount: 1,
    expiresAt: new Date(NOW.getTime() + 10 * DAY_MS),
    inviterFirstName: 'Riley',
    inviterLastName: 'Chen',
    ...over,
  };
}

function user(over: Record<string, unknown> = {}): Record<string, unknown> {
  return { id: USER_ID, email: 'dana@northwind.com', emailVerified: true, ...over };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.findInvite.mockResolvedValue(invite());
  mocks.findCompanyName.mockResolvedValue({ id: PARTY_ID, name: 'Northwind' });
  mocks.findUser.mockResolvedValue(user());
  mocks.getMemberRole.mockResolvedValue(undefined);
  mocks.getJoinSettings.mockResolvedValue(undefined);
  mocks.loadEligibility.mockResolvedValue({
    eligible: true,
    domains: ['northwind.com'],
    joinMode: 'request',
  });
});

describe('evaluateInvite — outcomes', () => {
  it('is ready for the invited, verified, non-member address', async () => {
    const result = await evaluateInvite(USER_ID, INVITE_ID, NOW);
    expect(result).toMatchObject({
      state: 'ready',
      companyName: 'Northwind',
      joinMode: 'request',
      user: { email: 'dana@northwind.com' },
    });
    expect(result.invite?.id).toBe(INVITE_ID);
  });

  it('is closed when there is no live invite', async () => {
    mocks.findInvite.mockResolvedValue(undefined);
    expect((await evaluateInvite(USER_ID, INVITE_ID, NOW)).state).toBe('closed');
  });

  it('is closed for a staged invite that has not been sent (sendCount 0)', async () => {
    mocks.findInvite.mockResolvedValue(invite({ sendCount: 0 }));
    const result = await evaluateInvite(USER_ID, INVITE_ID, NOW);
    expect(result).toEqual({ state: 'closed', user: { email: 'dana@northwind.com' } });
    expect(mocks.loadEligibility).not.toHaveBeenCalled();
  });

  it('is closed for a cancelled invite (the repository reads it as absent)', async () => {
    mocks.findInvite.mockResolvedValue(undefined);
    const result = await evaluateInvite(USER_ID, INVITE_ID, NOW);
    expect(result).toEqual({ state: 'closed', user: { email: 'dana@northwind.com' } });
  });

  it('is closed for an agency invite, whatever the viewer', async () => {
    mocks.findInvite.mockResolvedValue(invite({ partyType: 'agency' }));
    expect((await evaluateInvite(USER_ID, INVITE_ID, NOW)).state).toBe('closed');
    expect(mocks.loadEligibility).not.toHaveBeenCalled();
  });

  it('is closed when the party can no longer invite', async () => {
    mocks.loadEligibility.mockResolvedValue({ eligible: false });
    expect((await evaluateInvite(USER_ID, INVITE_ID, NOW)).state).toBe('closed');
  });

  it('is closed when the invited address is no longer on a domain the party holds', async () => {
    mocks.loadEligibility.mockResolvedValue({
      eligible: true,
      domains: ['northwind.io'],
      joinMode: 'auto',
    });
    expect((await evaluateInvite(USER_ID, INVITE_ID, NOW)).state).toBe('closed');
  });

  it('is closed when the company row is gone', async () => {
    mocks.findCompanyName.mockResolvedValue(undefined);
    expect((await evaluateInvite(USER_ID, INVITE_ID, NOW)).state).toBe('closed');
  });

  it('is other when the signed-in address differs', async () => {
    mocks.findUser.mockResolvedValue(user({ email: 'someone@else.com' }));
    const result = await evaluateInvite(USER_ID, INVITE_ID, NOW);
    expect(result.state).toBe('other');
    expect(result.user.email).toBe('someone@else.com');
  });

  it('is other when the account row is gone', async () => {
    mocks.findUser.mockResolvedValue(undefined);
    expect((await evaluateInvite(USER_ID, INVITE_ID, NOW)).state).toBe('other');
  });

  it('is unverified when the matching address has not been confirmed', async () => {
    mocks.findUser.mockResolvedValue(user({ emailVerified: false }));
    expect((await evaluateInvite(USER_ID, INVITE_ID, NOW)).state).toBe('unverified');
  });

  it('is already for a live member', async () => {
    mocks.getMemberRole.mockResolvedValue('member');
    expect((await evaluateInvite(USER_ID, INVITE_ID, NOW)).state).toBe('already');
    expect(mocks.getMemberRole).toHaveBeenCalledWith('company', PARTY_ID, USER_ID);
  });

  it('is closed once the invite was accepted and the person is no longer a member', async () => {
    mocks.findInvite.mockResolvedValue(invite({ acceptedAt: new Date(NOW.getTime() - DAY_MS) }));
    expect((await evaluateInvite(USER_ID, INVITE_ID, NOW)).state).toBe('closed');
  });

  it('is expired once the invite passed its expiry', async () => {
    mocks.findInvite.mockResolvedValue(invite({ expiresAt: new Date(NOW.getTime() - 1000) }));
    expect((await evaluateInvite(USER_ID, INVITE_ID, NOW)).state).toBe('expired');
  });

  it('treats an expiry equal to now as expired', async () => {
    mocks.findInvite.mockResolvedValue(invite({ expiresAt: NOW }));
    expect((await evaluateInvite(USER_ID, INVITE_ID, NOW)).state).toBe('expired');
  });

  it('still matches a case-variant stored address', async () => {
    mocks.findUser.mockResolvedValue(user({ email: 'Dana@Northwind.COM' }));
    expect((await evaluateInvite(USER_ID, INVITE_ID, NOW)).state).toBe('ready');
  });
});

describe('evaluateInvite — owner invite', () => {
  const OWNER_INVITE = { grantsRole: 'owner', email: 'dana@gmail.com' };

  beforeEach(() => {
    mocks.loadEligibility.mockResolvedValue({ eligible: false });
    mocks.findUser.mockResolvedValue(user({ email: 'dana@gmail.com' }));
  });

  it('is ready for a personal address on a company that holds no domain', async () => {
    mocks.findInvite.mockResolvedValue(invite(OWNER_INVITE));
    const result = await evaluateInvite(USER_ID, INVITE_ID, NOW);
    expect(result).toMatchObject({ state: 'ready', companyName: 'Northwind', joinMode: 'off' });
    expect(mocks.loadEligibility).not.toHaveBeenCalled();
  });

  it("uses the company's join mode when it has settings", async () => {
    mocks.findInvite.mockResolvedValue(invite(OWNER_INVITE));
    mocks.getJoinSettings.mockResolvedValue({ domainJoinMode: 'request' });
    expect((await evaluateInvite(USER_ID, INVITE_ID, NOW)).joinMode).toBe('request');
  });

  it('is closed for a staged owner invite (sendCount 0)', async () => {
    mocks.findInvite.mockResolvedValue(invite({ ...OWNER_INVITE, sendCount: 0 }));
    expect((await evaluateInvite(USER_ID, INVITE_ID, NOW)).state).toBe('closed');
  });

  it('is closed when the company row is gone', async () => {
    mocks.findInvite.mockResolvedValue(invite(OWNER_INVITE));
    mocks.findCompanyName.mockResolvedValue(undefined);
    expect((await evaluateInvite(USER_ID, INVITE_ID, NOW)).state).toBe('closed');
  });

  it('still reads a member invite on a domain-less company as closed', async () => {
    mocks.findInvite.mockResolvedValue(invite({ grantsRole: null, email: 'dana@gmail.com' }));
    expect((await evaluateInvite(USER_ID, INVITE_ID, NOW)).state).toBe('closed');
  });
});

describe('evaluateInvite — order', () => {
  it('reports other before unverified, already, accepted and expired', async () => {
    mocks.findUser.mockResolvedValue(user({ email: 'someone@else.com', emailVerified: false }));
    mocks.getMemberRole.mockResolvedValue('member');
    mocks.findInvite.mockResolvedValue(
      invite({ acceptedAt: NOW, expiresAt: new Date(NOW.getTime() - 1000) })
    );
    expect((await evaluateInvite(USER_ID, INVITE_ID, NOW)).state).toBe('other');
    expect(mocks.getMemberRole).not.toHaveBeenCalled();
  });

  it('reports unverified before already', async () => {
    mocks.findUser.mockResolvedValue(user({ emailVerified: false }));
    mocks.getMemberRole.mockResolvedValue('member');
    expect((await evaluateInvite(USER_ID, INVITE_ID, NOW)).state).toBe('unverified');
  });

  it('reports already before accepted and expired', async () => {
    mocks.getMemberRole.mockResolvedValue('member');
    mocks.findInvite.mockResolvedValue(
      invite({ acceptedAt: NOW, expiresAt: new Date(NOW.getTime() - 1000) })
    );
    expect((await evaluateInvite(USER_ID, INVITE_ID, NOW)).state).toBe('already');
  });

  it('reports accepted before expired', async () => {
    mocks.findInvite.mockResolvedValue(
      invite({ acceptedAt: NOW, expiresAt: new Date(NOW.getTime() - 1000) })
    );
    expect((await evaluateInvite(USER_ID, INVITE_ID, NOW)).state).toBe('closed');
  });
});
