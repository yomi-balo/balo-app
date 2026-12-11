import { describe, it, expect, vi, beforeEach } from 'vitest';

const mocks = vi.hoisted(() => ({ getSettings: vi.fn(), listDomains: vi.fn() }));

vi.mock('@balo/db', () => ({
  partyMembershipsRepository: { getPartyJoinSettings: mocks.getSettings },
  partyDomainsRepository: { listByParty: mocks.listDomains },
}));

import { loadInviteEligibility } from './eligibility';

const PARTY_ID = '11111111-1111-4111-8111-111111111111';

function settings(over: Record<string, unknown> = {}): Record<string, unknown> {
  return { domainJoinMode: 'auto', membershipAuthority: 'balo', isPersonal: false, ...over };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.getSettings.mockResolvedValue(settings());
  mocks.listDomains.mockResolvedValue([{ domain: 'northwind.com' }, { domain: 'northwind.io' }]);
});

describe('loadInviteEligibility', () => {
  it('is eligible with the party domains and join mode', async () => {
    expect(await loadInviteEligibility('company', PARTY_ID)).toEqual({
      eligible: true,
      domains: ['northwind.com', 'northwind.io'],
      joinMode: 'auto',
    });
    expect(mocks.getSettings).toHaveBeenCalledWith('company', PARTY_ID);
    expect(mocks.listDomains).toHaveBeenCalledWith('company', PARTY_ID);
  });

  it('stays eligible with Join mode Off', async () => {
    mocks.getSettings.mockResolvedValue(settings({ domainJoinMode: 'off' }));
    expect(await loadInviteEligibility('company', PARTY_ID)).toMatchObject({
      eligible: true,
      joinMode: 'off',
    });
  });

  it('is ineligible under directory authority', async () => {
    mocks.getSettings.mockResolvedValue(settings({ membershipAuthority: 'directory' }));
    expect(await loadInviteEligibility('company', PARTY_ID)).toEqual({ eligible: false });
  });

  it('is ineligible for a personal workspace', async () => {
    mocks.getSettings.mockResolvedValue(settings({ isPersonal: true }));
    expect(await loadInviteEligibility('company', PARTY_ID)).toEqual({ eligible: false });
  });

  it('is ineligible with no live domain', async () => {
    mocks.listDomains.mockResolvedValue([]);
    expect(await loadInviteEligibility('company', PARTY_ID)).toEqual({ eligible: false });
  });

  it('is ineligible when the party row is gone', async () => {
    mocks.getSettings.mockResolvedValue(undefined);
    expect(await loadInviteEligibility('agency', PARTY_ID)).toEqual({ eligible: false });
  });
});
