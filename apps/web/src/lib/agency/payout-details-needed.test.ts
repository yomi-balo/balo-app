import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('server-only', () => ({}));

const mockGetExpertStanding = vi.fn();
const mockHasPayoutDetails = vi.fn();
vi.mock('@balo/db', () => ({
  agenciesRepository: {
    getExpertStanding: (...args: unknown[]) => mockGetExpertStanding(...args),
  },
  payoutsRepository: {
    hasPayoutDetails: (...args: unknown[]) => mockHasPayoutDetails(...args),
  },
}));

const mockResolveViewerAgencyId = vi.fn();
vi.mock('./viewer-agency', () => ({
  resolveViewerAgencyId: (...args: unknown[]) => mockResolveViewerAgencyId(...args),
}));

const mockHasCapability = vi.fn();
vi.mock('@/lib/authz', () => ({
  CAPABILITIES: { MANAGE_BILLING: 'manage_billing' },
  hasCapability: (...args: unknown[]) => mockHasCapability(...args),
}));

import { log } from '@/lib/logging';
import type { SessionUser } from '@/lib/auth/session';
import { resolveAgencyPayoutDetailsNeeded } from './payout-details-needed';

const USER = { id: 'user-1' } as SessionUser;

function arrange(opts: { canManage: boolean; approvedCount: number; hasDetails: boolean }): void {
  mockResolveViewerAgencyId.mockResolvedValue('agency-1');
  mockHasCapability.mockResolvedValue(opts.canManage);
  mockGetExpertStanding.mockResolvedValue({ approvedCount: opts.approvedCount });
  mockHasPayoutDetails.mockResolvedValue(opts.hasDetails);
}

describe('resolveAgencyPayoutDetailsNeeded (BAL-699)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it.each([
    { canManage: true, approvedCount: 1, hasDetails: false, expected: true },
    { canManage: false, approvedCount: 1, hasDetails: false, expected: false },
    { canManage: true, approvedCount: 0, hasDetails: false, expected: false },
    { canManage: true, approvedCount: 1, hasDetails: true, expected: false },
    { canManage: false, approvedCount: 0, hasDetails: true, expected: false },
  ])(
    'manage_billing=$canManage, approved=$approvedCount, details=$hasDetails → $expected',
    async ({ expected, ...facts }) => {
      arrange(facts);
      await expect(resolveAgencyPayoutDetailsNeeded(USER)).resolves.toBe(expected);
      expect(mockHasCapability).toHaveBeenCalledWith(USER, 'manage_billing', {
        agencyId: 'agency-1',
      });
    }
  );

  it('is false, with no reads, for a viewer who belongs to no agency', async () => {
    mockResolveViewerAgencyId.mockResolvedValue(null);
    await expect(resolveAgencyPayoutDetailsNeeded(USER)).resolves.toBe(false);
    expect(mockGetExpertStanding).not.toHaveBeenCalled();
    expect(mockHasPayoutDetails).not.toHaveBeenCalled();
  });

  it('warns and hides the badge when a read fails', async () => {
    mockResolveViewerAgencyId.mockResolvedValue('agency-1');
    mockHasCapability.mockResolvedValue(true);
    mockGetExpertStanding.mockRejectedValue(new Error('db unreachable'));
    mockHasPayoutDetails.mockResolvedValue(false);

    await expect(resolveAgencyPayoutDetailsNeeded(USER)).resolves.toBe(false);
    expect(log.warn).toHaveBeenCalledWith('Failed to resolve agency payout-details nudge for nav', {
      userId: 'user-1',
      error: 'db unreachable',
    });
  });
});
