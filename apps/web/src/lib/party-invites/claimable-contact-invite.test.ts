import { describe, it, expect, vi, beforeEach } from 'vitest';

const mocks = vi.hoisted(() => ({
  listWaiting: vi.fn(),
  findCompanyName: vi.fn(),
  getJoinSettings: vi.fn(),
}));

vi.mock('@balo/db', () => ({
  partyInvitesRepository: {
    listWaitingCompanyInvitesForEmail: mocks.listWaiting,
    joinRoleOf: (row: { grantsRole?: string }) => (row.grantsRole === 'owner' ? 'owner' : 'member'),
  },
  companiesRepository: { findNameById: mocks.findCompanyName },
  partyMembershipsRepository: { getPartyJoinSettings: mocks.getJoinSettings },
}));

import { findClaimableContactInvite } from './claimable-contact-invite';

const NOW = new Date('2026-12-13T00:00:00Z');
const PARTY_ID = '22222222-2222-4222-8222-222222222222';

function invite(over: Record<string, unknown> = {}): Record<string, unknown> {
  return { id: 'inv-1', partyId: PARTY_ID, email: 'dana@gmail.com', grantsRole: 'owner', ...over };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.listWaiting.mockResolvedValue([invite()]);
  mocks.findCompanyName.mockResolvedValue({ id: PARTY_ID, name: 'Northwind' });
  mocks.getJoinSettings.mockResolvedValue(undefined);
});

describe('findClaimableContactInvite', () => {
  it('returns the owner invite with the company name and a default join mode of off', async () => {
    const result = await findClaimableContactInvite('dana@gmail.com', NOW);
    expect(result).toMatchObject({ companyName: 'Northwind', joinMode: 'off' });
    expect(result?.invite).toMatchObject({ id: 'inv-1' });
    expect(mocks.listWaiting).toHaveBeenCalledWith('dana@gmail.com', NOW);
  });

  it("uses the company's join mode when it has settings", async () => {
    mocks.getJoinSettings.mockResolvedValue({ domainJoinMode: 'auto' });
    expect((await findClaimableContactInvite('dana@gmail.com', NOW))?.joinMode).toBe('auto');
  });

  it('skips a member invite and takes the newest owner invite', async () => {
    mocks.listWaiting.mockResolvedValue([
      invite({ id: 'member-invite', grantsRole: null }),
      invite({ id: 'owner-invite' }),
    ]);
    const result = await findClaimableContactInvite('dana@gmail.com', NOW);
    expect(result?.invite).toMatchObject({ id: 'owner-invite' });
  });

  it('is null when only member invites wait', async () => {
    mocks.listWaiting.mockResolvedValue([invite({ grantsRole: null })]);
    expect(await findClaimableContactInvite('dana@gmail.com', NOW)).toBeNull();
    expect(mocks.findCompanyName).not.toHaveBeenCalled();
  });

  it('is null when no invite waits (a staged invite is never listed)', async () => {
    mocks.listWaiting.mockResolvedValue([]);
    expect(await findClaimableContactInvite('dana@gmail.com', NOW)).toBeNull();
  });

  it('is null when the company row is gone', async () => {
    mocks.findCompanyName.mockResolvedValue(undefined);
    expect(await findClaimableContactInvite('dana@gmail.com', NOW)).toBeNull();
  });

  describe('with a company scope', () => {
    const OTHER_ID = '33333333-3333-4333-8333-333333333333';

    it('claims only the named company when the address is staged by two', async () => {
      mocks.listWaiting.mockResolvedValue([
        invite({ id: 'invite-a' }),
        invite({ id: 'invite-b', partyId: OTHER_ID }),
      ]);
      const result = await findClaimableContactInvite('dana@gmail.com', NOW, {
        companyId: OTHER_ID,
      });
      expect(result?.invite).toMatchObject({ id: 'invite-b', partyId: OTHER_ID });
      expect(mocks.findCompanyName).toHaveBeenCalledWith(OTHER_ID);
    });

    it('is null when the named company staged no owner invite for the address', async () => {
      mocks.listWaiting.mockResolvedValue([invite({ id: 'invite-a' })]);
      expect(
        await findClaimableContactInvite('dana@gmail.com', NOW, { companyId: OTHER_ID })
      ).toBeNull();
      expect(mocks.findCompanyName).not.toHaveBeenCalled();
    });

    it('still skips a member invite from the named company', async () => {
      mocks.listWaiting.mockResolvedValue([invite({ grantsRole: null })]);
      expect(
        await findClaimableContactInvite('dana@gmail.com', NOW, { companyId: PARTY_ID })
      ).toBeNull();
    });
  });
});
