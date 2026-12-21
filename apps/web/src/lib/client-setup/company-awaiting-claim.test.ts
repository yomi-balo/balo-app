import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('server-only', () => ({}));

const { mockGetParty } = vi.hoisted(() => ({ mockGetParty: vi.fn() }));

vi.mock('@balo/db', () => ({
  partyDomainsStaffRepository: { getPartyForStaff: (...a: unknown[]) => mockGetParty(...a) },
}));

import { companyAwaitsClaim } from './company-awaiting-claim';

beforeEach(() => {
  vi.clearAllMocks();
});

describe('companyAwaitsClaim', () => {
  it('is true for a non-personal company with no members, reading the company party', async () => {
    mockGetParty.mockResolvedValue({ name: 'Acme', isPersonal: false, memberCount: 0 });
    expect(await companyAwaitsClaim('co-1')).toBe(true);
    expect(mockGetParty).toHaveBeenCalledWith('company', 'co-1');
  });

  it('is false once anyone has joined', async () => {
    mockGetParty.mockResolvedValue({ name: 'Acme', isPersonal: false, memberCount: 1 });
    expect(await companyAwaitsClaim('co-1')).toBe(false);
  });

  it('is false for a personal workspace', async () => {
    mockGetParty.mockResolvedValue({ name: 'Me', isPersonal: true, memberCount: 0 });
    expect(await companyAwaitsClaim('co-1')).toBe(false);
  });

  it('is false for an unknown company', async () => {
    mockGetParty.mockResolvedValue(undefined);
    expect(await companyAwaitsClaim('missing')).toBe(false);
  });
});
