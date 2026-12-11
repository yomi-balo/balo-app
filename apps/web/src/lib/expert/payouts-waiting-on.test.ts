import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('server-only', () => ({}));

const mocks = vi.hoisted(() => ({
  hasCapability: vi.fn(),
  getSummaryById: vi.fn(),
}));

vi.mock('@balo/db', () => ({
  agenciesRepository: { getSummaryById: (...a: unknown[]) => mocks.getSummaryById(...a) },
}));
vi.mock('@/lib/authz', () => ({
  hasCapability: (...a: unknown[]) => mocks.hasCapability(...a),
  CAPABILITIES: { MANAGE_BILLING: 'manage_billing' },
}));

import { resolvePayoutsWaitingOn } from './payouts-waiting-on';

const USER = { id: 'user-1' };

beforeEach(() => {
  vi.clearAllMocks();
  mocks.hasCapability.mockResolvedValue(false);
  mocks.getSummaryById.mockResolvedValue({ id: 'agency-1', name: 'Lattice', memberCount: 3 });
});

describe('resolvePayoutsWaitingOn', () => {
  it('names the agency for a member whose payouts step is open', async () => {
    expect(await resolvePayoutsWaitingOn(USER, 'agency-1', false)).toBe('Lattice');
    expect(mocks.hasCapability).toHaveBeenCalledWith(USER, 'manage_billing', {
      agencyId: 'agency-1',
    });
  });

  it('is null, reading nothing, once payouts are done', async () => {
    expect(await resolvePayoutsWaitingOn(USER, 'agency-1', true)).toBeNull();
    expect(mocks.hasCapability).not.toHaveBeenCalled();
  });

  it('is null, reading nothing, when the profile has no agency', async () => {
    expect(await resolvePayoutsWaitingOn(USER, null, false)).toBeNull();
    expect(mocks.hasCapability).not.toHaveBeenCalled();
  });

  it('is null for a billing manager, so a solo expert never sees an agency', async () => {
    mocks.hasCapability.mockResolvedValue(true);
    expect(await resolvePayoutsWaitingOn(USER, 'agency-1', false)).toBeNull();
    expect(mocks.getSummaryById).not.toHaveBeenCalled();
  });

  it('is null when the agency cannot be found', async () => {
    mocks.getSummaryById.mockResolvedValue(undefined);
    expect(await resolvePayoutsWaitingOn(USER, 'agency-1', false)).toBeNull();
  });
});
