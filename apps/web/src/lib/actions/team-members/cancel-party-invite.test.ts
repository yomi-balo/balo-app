import { describe, it, expect, vi, beforeEach } from 'vitest';
import { log } from '@/lib/logging';

const mocks = vi.hoisted(() => ({
  getMemberRole: vi.fn(),
  findById: vi.fn(),
  cancel: vi.fn(),
  requireUser: vi.fn(),
  emitCancelled: vi.fn(),
  revalidatePath: vi.fn(),
}));

vi.mock('@balo/db', () => ({
  partyMembershipsRepository: { getMemberRole: mocks.getMemberRole },
  partyInvitesRepository: { findById: mocks.findById, cancel: mocks.cancel },
}));
vi.mock('@/lib/auth/session', () => ({ requireOnboardedUser: () => mocks.requireUser() }));
vi.mock('@/lib/analytics/party-invites', () => ({
  emitInviteCancelled: (...a: unknown[]) => mocks.emitCancelled(...a),
}));
vi.mock('next/cache', () => ({ revalidatePath: (...a: unknown[]) => mocks.revalidatePath(...a) }));

import { cancelPartyInvite } from './cancel-party-invite';

const PARTY_ID = '11111111-1111-4111-8111-111111111111';
const INVITE_ID = '22222222-2222-4222-8222-222222222222';
const ACTOR_ID = '33333333-3333-4333-8333-333333333333';
const DAY_MS = 86_400_000;

function invite(over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: INVITE_ID,
    partyType: 'company',
    partyId: PARTY_ID,
    lastSentAt: new Date(Date.now() - 4 * DAY_MS - 1000),
    ...over,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.requireUser.mockResolvedValue({ id: ACTOR_ID });
  mocks.getMemberRole.mockResolvedValue('owner');
  mocks.findById.mockResolvedValue(invite());
  mocks.cancel.mockResolvedValue({ outcome: 'cancelled', invite: { id: INVITE_ID } });
});

describe('cancelPartyInvite', () => {
  it('refuses a signed-out caller', async () => {
    mocks.requireUser.mockRejectedValue(new Error('no session'));
    expect(await cancelPartyInvite({ inviteId: INVITE_ID })).toEqual({
      success: false,
      error: 'You must be signed in to do this.',
    });
    expect(mocks.cancel).not.toHaveBeenCalled();
  });

  it('rejects a non-uuid id', async () => {
    expect(await cancelPartyInvite({ inviteId: 'nope' })).toEqual({
      success: false,
      error: 'Invalid request.',
    });
    expect(mocks.findById).not.toHaveBeenCalled();
  });

  it('refuses a non-manager and leaves the repository untouched', async () => {
    mocks.getMemberRole.mockResolvedValue('member');

    expect(await cancelPartyInvite({ inviteId: INVITE_ID })).toEqual({
      success: false,
      error: 'This invite is no longer open.',
    });
    expect(mocks.cancel).not.toHaveBeenCalled();
    expect(mocks.emitCancelled).not.toHaveBeenCalled();
  });

  it('refuses another party’s invite with the same message as an unknown id', async () => {
    mocks.getMemberRole.mockResolvedValue(undefined);
    const otherParty = await cancelPartyInvite({ inviteId: INVITE_ID });

    mocks.findById.mockResolvedValue(undefined);
    const unknown = await cancelPartyInvite({ inviteId: INVITE_ID });

    expect(otherParty).toEqual(unknown);
    expect(mocks.cancel).not.toHaveBeenCalled();
  });

  it('gates on the invite’s own party', async () => {
    mocks.findById.mockResolvedValue(invite({ partyType: 'agency' }));

    await cancelPartyInvite({ inviteId: INVITE_ID });

    expect(mocks.getMemberRole).toHaveBeenCalledWith('agency', PARTY_ID, ACTOR_ID);
  });

  it('says the invite is closed when it does not exist or is already gone', async () => {
    mocks.findById.mockResolvedValue(undefined);
    expect(await cancelPartyInvite({ inviteId: INVITE_ID })).toEqual({
      success: false,
      error: 'This invite is no longer open.',
    });

    mocks.findById.mockResolvedValue(invite());
    mocks.cancel.mockResolvedValue({ outcome: 'not_found' });
    expect(await cancelPartyInvite({ inviteId: INVITE_ID })).toEqual({
      success: false,
      error: 'This invite is no longer open.',
    });
    expect(mocks.emitCancelled).not.toHaveBeenCalled();
  });

  it('cancels, counts the whole days waited, logs and revalidates', async () => {
    expect(await cancelPartyInvite({ inviteId: INVITE_ID })).toEqual({ success: true });

    expect(mocks.cancel).toHaveBeenCalledWith({ inviteId: INVITE_ID, actorUserId: ACTOR_ID });
    expect(mocks.emitCancelled).toHaveBeenCalledWith({
      partyType: 'company',
      daysWaiting: 4,
      actorUserId: ACTOR_ID,
    });
    expect(log.info).toHaveBeenCalledWith('Party invite cancelled', {
      inviteId: INVITE_ID,
      partyType: 'company',
      partyId: PARTY_ID,
      actorUserId: ACTOR_ID,
    });
    expect(mocks.revalidatePath).toHaveBeenCalledWith('/settings/team');
  });

  it('revalidates the expert settings surface for an agency invite', async () => {
    mocks.findById.mockResolvedValue(invite({ partyType: 'agency' }));

    await cancelPartyInvite({ inviteId: INVITE_ID });

    expect(mocks.revalidatePath).toHaveBeenCalledWith('/expert/settings');
  });

  it('returns retry copy, and logs an error, when the write throws', async () => {
    mocks.cancel.mockRejectedValue(new Error('db down'));

    expect(await cancelPartyInvite({ inviteId: INVITE_ID })).toEqual({
      success: false,
      error: "We couldn't cancel that invite. Try again.",
    });
    expect(log.error).toHaveBeenCalledWith(
      'Failed to cancel party invite',
      expect.objectContaining({ inviteId: INVITE_ID, error: 'db down' })
    );
  });
});
