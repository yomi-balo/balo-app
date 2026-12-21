import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('server-only', () => ({}));

const { mockFindUser, mockEverMember } = vi.hoisted(() => ({
  mockFindUser: vi.fn(),
  mockEverMember: vi.fn(),
}));

vi.mock('@balo/db', () => ({
  usersRepository: { findById: (...a: unknown[]) => mockFindUser(...a) },
  partyMembershipsRepository: {
    hasEverBeenCompanyMember: (...a: unknown[]) => mockEverMember(...a),
  },
}));

import { resolveChangeRequester } from './change-request-requester';

const INPUT = { requestedByUserId: 'u-1', companyId: 'co-1', companyName: 'Acme' };

describe('resolveChangeRequester', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('labels a never-member requester as Balo staff, never with the client company', async () => {
    mockFindUser.mockResolvedValue({ firstName: ' Luke ' });
    mockEverMember.mockResolvedValue(false);
    await expect(resolveChangeRequester(INPUT)).resolves.toEqual({
      firstName: 'Luke',
      raisedByBalo: true,
      label: 'Luke @ Balo',
    });
    expect(mockEverMember).toHaveBeenCalledWith('co-1', 'u-1');
  });

  it('labels a client with the company', async () => {
    mockFindUser.mockResolvedValue({ firstName: 'Dana' });
    mockEverMember.mockResolvedValue(true);
    await expect(resolveChangeRequester(INPUT)).resolves.toEqual({
      firstName: 'Dana',
      raisedByBalo: false,
      label: 'Dana @ Acme',
    });
  });

  it('falls back to Balo alone for staff with no first name', async () => {
    mockFindUser.mockResolvedValue({ firstName: null });
    mockEverMember.mockResolvedValue(false);
    const result = await resolveChangeRequester(INPUT);
    expect(result.label).toBe('Balo');
    expect(result.firstName).toBe('');
  });

  it('falls back to "The client" when a client has neither name nor company', async () => {
    mockFindUser.mockResolvedValue(undefined);
    mockEverMember.mockResolvedValue(true);
    const result = await resolveChangeRequester({ ...INPUT, companyName: '  ' });
    expect(result.label).toBe('The client');
    expect(result.raisedByBalo).toBe(false);
  });
});
