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

const { mockSetFlag, InvalidKickoffStateError, TaxAlreadyLockedError } = vi.hoisted(() => {
  class InvalidKickoffStateError extends Error {}
  class TaxAlreadyLockedError extends Error {}
  return { mockSetFlag: vi.fn(), InvalidKickoffStateError, TaxAlreadyLockedError };
});

vi.mock('@balo/db', () => ({
  projectRequestsRepository: {
    setDeliveredToAustralia: (...args: unknown[]) => mockSetFlag(...args),
  },
  InvalidKickoffStateError,
  TaxAlreadyLockedError,
}));

import { revalidatePath } from 'next/cache';
import { log } from '@/lib/logging';
import { setDeliveredToAustraliaAction } from './set-delivered-to-australia';

const ADMIN = { id: 'user-admin', platformRole: 'admin' as const };
const PERMISSION_DENIED = 'You do not have permission to do this.';
const REASON = "The work is for Contoso's Sydney office.";

const VALID_INPUT = { requestId: REQUEST_ID, deliveredToAustralia: true, reason: REASON };

beforeEach(() => {
  vi.clearAllMocks();
  mockGetCurrentUser.mockResolvedValue(ADMIN);
  mockActorHoldsLive.mockImplementation(async () => true);
  mockSetFlag.mockResolvedValue({ request: {}, changed: true });
});

describe('setDeliveredToAustraliaAction', () => {
  it('denies a caller without the capability; nothing is written', async () => {
    mockGetCurrentUser.mockResolvedValue({ id: 'user-1', platformRole: 'user' });

    await expect(setDeliveredToAustraliaAction(VALID_INPUT)).resolves.toEqual({
      success: false,
      error: PERMISSION_DENIED,
      code: 'denied',
    });
    expect(mockSetFlag).not.toHaveBeenCalled();
  });

  it.each([
    ['empty', ''],
    ['whitespace', '   '],
  ])('asks for a reason when it is %s', async (_label, reason) => {
    await expect(setDeliveredToAustraliaAction({ ...VALID_INPUT, reason })).resolves.toEqual({
      success: false,
      error: 'Add a reason so the audit log shows why this changed.',
      field: 'reason',
    });
    expect(mockSetFlag).not.toHaveBeenCalled();
  });

  it('rejects a reason over 500 characters on the reason field', async () => {
    const result = await setDeliveredToAustraliaAction({
      ...VALID_INPUT,
      reason: 'x'.repeat(501),
    });

    expect(result).toMatchObject({ success: false, field: 'reason' });
    expect(mockSetFlag).not.toHaveBeenCalled();
  });

  it('rejects a malformed request id without a field error', async () => {
    await expect(
      setDeliveredToAustraliaAction({ ...VALID_INPUT, requestId: 'nope' })
    ).resolves.toEqual({ success: false, error: 'Invalid request.' });
    expect(mockSetFlag).not.toHaveBeenCalled();
  });

  it('sets the flag with the trimmed reason, logs, revalidates and confirms GST', async () => {
    await expect(
      setDeliveredToAustraliaAction({ ...VALID_INPUT, reason: `  ${REASON}  ` })
    ).resolves.toEqual({ success: true, message: 'GST applied: team in Australia.' });

    expect(mockSetFlag).toHaveBeenCalledWith({
      requestId: REQUEST_ID,
      deliveredToAustralia: true,
      actorUserId: ADMIN.id,
      reason: REASON,
    });
    expect(log.info).toHaveBeenCalledWith(
      'Delivered-to-Australia flag set',
      expect.objectContaining({ requestId: REQUEST_ID, deliveredToAustralia: true, changed: true })
    );
    expect(revalidatePath).toHaveBeenCalledWith(`/projects/${REQUEST_ID}`);
  });

  it('confirms the removal copy when the flag is cleared', async () => {
    await expect(
      setDeliveredToAustraliaAction({ ...VALID_INPUT, deliveredToAustralia: false })
    ).resolves.toEqual({ success: true, message: 'Team in Australia removed.' });
  });

  it('maps a locked tax to the refusal copy', async () => {
    mockSetFlag.mockRejectedValue(new TaxAlreadyLockedError());

    await expect(setDeliveredToAustraliaAction(VALID_INPUT)).resolves.toEqual({
      success: false,
      error: "The tax has already locked, so this can't change now.",
    });
    expect(log.error).not.toHaveBeenCalled();
  });

  it('maps a request that moved on to stale copy', async () => {
    mockSetFlag.mockRejectedValue(new InvalidKickoffStateError('kickoff_approved'));

    await expect(setDeliveredToAustraliaAction(VALID_INPUT)).resolves.toEqual({
      success: false,
      error: 'This request is no longer awaiting kickoff.',
    });
  });

  it('logs an unexpected failure and returns the save-failed copy', async () => {
    mockSetFlag.mockRejectedValue(new Error('db down'));

    await expect(setDeliveredToAustraliaAction(VALID_INPUT)).resolves.toEqual({
      success: false,
      error: "Couldn't save that change. Nothing was changed — try again.",
    });
    expect(log.error).toHaveBeenCalledWith(
      'Failed to set the delivered-to-Australia flag',
      expect.objectContaining({ requestId: REQUEST_ID, userId: ADMIN.id, error: 'db down' })
    );
  });
});
