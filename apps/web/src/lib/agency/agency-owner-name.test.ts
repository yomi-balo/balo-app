import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('server-only', () => ({}));

const mockListUserIdsWithCapability = vi.fn();
const mockFindById = vi.fn();
vi.mock('@balo/db', () => ({
  partyMembershipsRepository: {
    listUserIdsWithCapability: (...args: unknown[]) => mockListUserIdsWithCapability(...args),
  },
  usersRepository: { findById: (...args: unknown[]) => mockFindById(...args) },
}));

import { resolveAgencyOwnerName } from './agency-owner-name';

describe('resolveAgencyOwnerName (BAL-699)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("returns the first manage_org holder's full name", async () => {
    mockListUserIdsWithCapability.mockResolvedValue(['owner-1', 'owner-2']);
    mockFindById.mockResolvedValue({ firstName: 'Dana', lastName: 'Park' });

    await expect(resolveAgencyOwnerName('agency-1')).resolves.toBe('Dana Park');
    expect(mockListUserIdsWithCapability).toHaveBeenCalledWith('agency', 'agency-1', 'manage_org');
    expect(mockFindById).toHaveBeenCalledWith('owner-1');
  });

  it('returns a first name alone when there is no last name', async () => {
    mockListUserIdsWithCapability.mockResolvedValue(['owner-1']);
    mockFindById.mockResolvedValue({ firstName: 'Dana', lastName: null });

    await expect(resolveAgencyOwnerName('agency-1')).resolves.toBe('Dana');
  });

  it('returns null when the agency has no manage_org holder, without reading a user', async () => {
    mockListUserIdsWithCapability.mockResolvedValue([]);

    await expect(resolveAgencyOwnerName('agency-1')).resolves.toBeNull();
    expect(mockFindById).not.toHaveBeenCalled();
  });

  it('returns null when the holder has no name', async () => {
    mockListUserIdsWithCapability.mockResolvedValue(['owner-1']);
    mockFindById.mockResolvedValue({ firstName: null, lastName: null });

    await expect(resolveAgencyOwnerName('agency-1')).resolves.toBeNull();
  });

  it('returns null when the holder row is gone', async () => {
    mockListUserIdsWithCapability.mockResolvedValue(['owner-1']);
    mockFindById.mockResolvedValue(undefined);

    await expect(resolveAgencyOwnerName('agency-1')).resolves.toBeNull();
  });

  it('lets a failed read propagate', async () => {
    mockListUserIdsWithCapability.mockRejectedValue(new Error('db down'));

    await expect(resolveAgencyOwnerName('agency-1')).rejects.toThrow('db down');
  });
});
