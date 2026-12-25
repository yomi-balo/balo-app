import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { PlatformCapability } from '@balo/shared/authz';

const REQUEST_ID = 'a0000000-0000-4000-8000-000000000001';

vi.mock('server-only', () => ({}));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));

const mockGetCurrentUser = vi.fn();
vi.mock('@/lib/auth/session', () => ({
  getCurrentUser: () => mockGetCurrentUser(),
}));

const mockActorHoldsLive = vi.fn<
  (userId: string, capability: PlatformCapability) => Promise<boolean>
>(async () => true);
vi.mock('@/lib/authz/live-platform-capability', () => ({
  actorHoldsPlatformCapability: (userId: string, capability: PlatformCapability) =>
    mockActorHoldsLive(userId, capability),
}));

const mockReport = vi.fn();
vi.mock('@/lib/tax/report-kickoff-tax-lock', () => ({
  reportKickoffTaxLock: (...args: unknown[]) => mockReport(...args),
}));

const { mockRetry, InvalidKickoffStateError, TaxLockBeforeBillingError } = vi.hoisted(() => {
  class InvalidKickoffStateError extends Error {}
  class TaxLockBeforeBillingError extends Error {}
  return { mockRetry: vi.fn(), InvalidKickoffStateError, TaxLockBeforeBillingError };
});

vi.mock('@balo/db', () => ({
  projectRequestsRepository: { retryTaxLock: (...args: unknown[]) => mockRetry(...args) },
  InvalidKickoffStateError,
  TaxLockBeforeBillingError,
}));

import { revalidatePath } from 'next/cache';
import { log } from '@/lib/logging';
import { retryTaxLockAction } from './retry-tax-lock';

const ADMIN = { id: 'user-admin', platformRole: 'admin' as const };
const PERMISSION_DENIED = 'You do not have permission to do this.';

function lockedOutcome(rateBps: number, label: string): Record<string, unknown> {
  return {
    outcome: 'locked',
    billingEntityCode: 'AU',
    ruleId: 'rule-1',
    rateBps,
    label,
    previewDiffered: false,
    deliveredToAustralia: false,
    deliveredToAustraliaSource: 'none',
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mockGetCurrentUser.mockResolvedValue(ADMIN);
  mockActorHoldsLive.mockImplementation(async () => true);
  mockRetry.mockResolvedValue({ request: {}, taxLock: lockedOutcome(1000, 'GST') });
});

describe('retryTaxLockAction', () => {
  it('denies a caller without the capability; nothing is written', async () => {
    mockGetCurrentUser.mockResolvedValue({ id: 'user-1', platformRole: 'user' });

    await expect(retryTaxLockAction({ requestId: REQUEST_ID })).resolves.toEqual({
      success: false,
      error: PERMISSION_DENIED,
    });
    expect(mockRetry).not.toHaveBeenCalled();
  });

  it('denies when the live row has revoked the capability', async () => {
    mockActorHoldsLive.mockImplementation(async () => false);

    await expect(retryTaxLockAction({ requestId: REQUEST_ID })).resolves.toEqual({
      success: false,
      error: PERMISSION_DENIED,
    });
    expect(mockRetry).not.toHaveBeenCalled();
  });

  it('rejects a malformed request id before touching the repository', async () => {
    await expect(retryTaxLockAction({ requestId: 'nope' })).resolves.toEqual({
      success: false,
      error: 'Invalid request.',
    });
    expect(mockRetry).not.toHaveBeenCalled();
  });

  it('locks, reports the outcome for the staff member and revalidates', async () => {
    await expect(retryTaxLockAction({ requestId: REQUEST_ID })).resolves.toEqual({
      success: true,
      message: 'Tax locked: GST 10%.',
    });

    expect(mockRetry).toHaveBeenCalledWith({ requestId: REQUEST_ID, actorUserId: ADMIN.id });
    expect(mockReport).toHaveBeenCalledWith(
      REQUEST_ID,
      expect.objectContaining({ outcome: 'locked' }),
      ADMIN.id,
      'staff_retry'
    );
    expect(revalidatePath).toHaveBeenCalledWith(`/projects/${REQUEST_ID}`);
  });

  it('drops the percentage from a zero-rated lock', async () => {
    mockRetry.mockResolvedValue({ request: {}, taxLock: lockedOutcome(0, 'GST-free') });

    await expect(retryTaxLockAction({ requestId: REQUEST_ID })).resolves.toEqual({
      success: true,
      message: 'Tax locked: GST-free.',
    });
  });

  it('says so when another writer already locked the tax', async () => {
    mockRetry.mockResolvedValue({ request: {}, taxLock: { outcome: 'already_locked' } });

    await expect(retryTaxLockAction({ requestId: REQUEST_ID })).resolves.toEqual({
      success: true,
      message: 'The tax is already locked.',
    });
  });

  it('returns the fix-the-rule copy while no rule applies, and still reports it', async () => {
    const taxLock = { outcome: 'no_rule', reason: 'rule_disabled' };
    mockRetry.mockResolvedValue({ request: {}, taxLock });

    await expect(retryTaxLockAction({ requestId: REQUEST_ID })).resolves.toEqual({
      success: false,
      error: 'No tax rule applies yet. Fix the rule in Tax and billing, then try again.',
    });
    expect(mockReport).toHaveBeenCalledWith(REQUEST_ID, taxLock, ADMIN.id, 'staff_retry');
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it('maps a request that moved on to stale copy', async () => {
    mockRetry.mockRejectedValue(new InvalidKickoffStateError('kickoff_approved'));

    await expect(retryTaxLockAction({ requestId: REQUEST_ID })).resolves.toEqual({
      success: false,
      error: 'This request is no longer awaiting kickoff.',
    });
    expect(log.error).not.toHaveBeenCalled();
  });

  it('maps an unconfirmed billing gate to billing-first copy', async () => {
    mockRetry.mockRejectedValue(new TaxLockBeforeBillingError());

    await expect(retryTaxLockAction({ requestId: REQUEST_ID })).resolves.toEqual({
      success: false,
      error: 'The client needs to add billing details first.',
    });
  });

  it('logs an unexpected failure and returns the generic error', async () => {
    mockRetry.mockRejectedValue(new Error('db down'));

    await expect(retryTaxLockAction({ requestId: REQUEST_ID })).resolves.toEqual({
      success: false,
      error: 'Could not lock the tax. Please try again.',
    });
    expect(log.error).toHaveBeenCalledWith(
      'Failed to retry the tax lock',
      expect.objectContaining({ requestId: REQUEST_ID, userId: ADMIN.id, error: 'db down' })
    );
  });
});
