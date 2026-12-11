import { describe, it, expect, vi, beforeEach } from 'vitest';
import { log } from '@/lib/logging';

// @/lib/authz and the shared invite rules are REAL; only repositories and seams are mocked.

const mocks = vi.hoisted(() => ({
  getMemberRole: vi.fn(),
  findById: vi.fn(),
  resend: vi.fn(),
  findAccountsByEmails: vi.fn(),
  findNameById: vi.fn(),
  getSummaryById: vi.fn(),
  loadEligibility: vi.fn(),
  requireUser: vi.fn(),
  publish: vi.fn(),
  emitResent: vi.fn(),
  revalidatePath: vi.fn(),
}));

vi.mock('@balo/db', () => ({
  partyMembershipsRepository: { getMemberRole: mocks.getMemberRole },
  partyInvitesRepository: {
    findById: mocks.findById,
    resend: mocks.resend,
    findAccountsByEmails: mocks.findAccountsByEmails,
  },
  companiesRepository: { findNameById: mocks.findNameById },
  agenciesRepository: { getSummaryById: mocks.getSummaryById },
}));
vi.mock('@/lib/auth/session', () => ({ requireOnboardedUser: () => mocks.requireUser() }));
vi.mock('@/lib/party-invites/eligibility', () => ({
  loadInviteEligibility: mocks.loadEligibility,
}));
vi.mock('@/lib/notifications/publish', () => ({
  publishNotificationEvent: (...a: unknown[]) => mocks.publish(...a),
}));
vi.mock('@/lib/analytics/party-invites', () => ({
  emitInviteResent: (...a: unknown[]) => mocks.emitResent(...a),
}));
vi.mock('next/cache', () => ({ revalidatePath: (...a: unknown[]) => mocks.revalidatePath(...a) }));

import { resendPartyInvite } from './resend-party-invite';

const PARTY_ID = '11111111-1111-4111-8111-111111111111';
const INVITE_ID = '22222222-2222-4222-8222-222222222222';
const ACTOR_ID = '33333333-3333-4333-8333-333333333333';
const ACCOUNT_ID = '44444444-4444-4444-8444-444444444444';
const AUDIT_ID = '55555555-5555-4555-8555-555555555555';
const DAY_MS = 86_400_000;

const NEW_EXPIRY = new Date(Date.now() + 30 * DAY_MS);

function invite(over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: INVITE_ID,
    partyType: 'company',
    partyId: PARTY_ID,
    email: 'dana@northwind.com',
    lastSentAt: new Date(Date.now() - 5 * DAY_MS),
    inviterFirstName: 'Sam',
    inviterLastName: 'Okafor',
    ...over,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.requireUser.mockResolvedValue({ id: ACTOR_ID });
  mocks.getMemberRole.mockResolvedValue('admin');
  mocks.findById.mockResolvedValue(invite());
  mocks.loadEligibility.mockResolvedValue({
    eligible: true,
    domains: ['northwind.com'],
    joinMode: 'auto',
  });
  mocks.resend.mockResolvedValue({
    outcome: 'resent',
    invite: { id: INVITE_ID, expiresAt: NEW_EXPIRY },
    previousSentAt: new Date(Date.now() - 5 * DAY_MS - 1000),
    auditEventId: AUDIT_ID,
  });
  mocks.findAccountsByEmails.mockResolvedValue([]);
  mocks.findNameById.mockResolvedValue({ id: PARTY_ID, name: 'Northwind' });
  mocks.getSummaryById.mockResolvedValue({ id: PARTY_ID, name: 'CloudPeak', memberCount: 2 });
  mocks.publish.mockResolvedValue(undefined);
});

describe('resendPartyInvite — gates', () => {
  it('refuses a signed-out caller', async () => {
    mocks.requireUser.mockRejectedValue(new Error('no session'));
    expect(await resendPartyInvite({ inviteId: INVITE_ID })).toEqual({
      success: false,
      error: 'You must be signed in to do this.',
    });
    expect(mocks.resend).not.toHaveBeenCalled();
  });

  it('rejects a non-uuid id before any read', async () => {
    expect(await resendPartyInvite({ inviteId: 'nope' })).toEqual({
      success: false,
      error: 'Invalid request.',
    });
    expect(mocks.findById).not.toHaveBeenCalled();
  });

  it('refuses a non-manager and leaves the repository untouched', async () => {
    mocks.getMemberRole.mockResolvedValue('member');

    expect(await resendPartyInvite({ inviteId: INVITE_ID })).toEqual({
      success: false,
      error: 'This invite is no longer open.',
    });
    expect(mocks.resend).not.toHaveBeenCalled();
    expect(mocks.publish).not.toHaveBeenCalled();
  });

  it('refuses another party’s invite with the same message as an unknown id', async () => {
    mocks.getMemberRole.mockResolvedValue(undefined);
    const otherParty = await resendPartyInvite({ inviteId: INVITE_ID });

    mocks.findById.mockResolvedValue(undefined);
    const unknown = await resendPartyInvite({ inviteId: INVITE_ID });

    expect(otherParty).toEqual(unknown);
    expect(mocks.resend).not.toHaveBeenCalled();
  });

  it('gates on the invite’s own party, not the caller’s', async () => {
    mocks.findById.mockResolvedValue(invite({ partyType: 'agency' }));

    await resendPartyInvite({ inviteId: INVITE_ID });

    expect(mocks.getMemberRole).toHaveBeenCalledWith('agency', PARTY_ID, ACTOR_ID);
  });

  it('says the invite is closed when it does not exist', async () => {
    mocks.findById.mockResolvedValue(undefined);
    expect(await resendPartyInvite({ inviteId: INVITE_ID })).toEqual({
      success: false,
      error: 'This invite is no longer open.',
    });
  });

  it('refuses when the party can no longer invite', async () => {
    mocks.loadEligibility.mockResolvedValue({ eligible: false });

    const result = await resendPartyInvite({ inviteId: INVITE_ID });

    expect(result).toMatchObject({ success: false });
    expect(mocks.resend).not.toHaveBeenCalled();
  });

  it('refuses with the outside-domain copy when the team no longer holds the address’s domain', async () => {
    mocks.loadEligibility.mockResolvedValue({
      eligible: true,
      domains: ['northwind.io'],
      joinMode: 'auto',
    });

    const result = await resendPartyInvite({ inviteId: INVITE_ID });

    expect(result).toMatchObject({ success: false });
    if (!result.success) {
      expect(result.error).toContain('dana@northwind.com');
      expect(result.error).toContain('@northwind.io');
    }
    expect(mocks.resend).not.toHaveBeenCalled();
  });

  it('returns the closed copy when the repository finds nothing to resend', async () => {
    mocks.resend.mockResolvedValue({ outcome: 'not_found' });

    expect(await resendPartyInvite({ inviteId: INVITE_ID })).toEqual({
      success: false,
      error: 'This invite is no longer open.',
    });
    expect(mocks.publish).not.toHaveBeenCalled();
    expect(mocks.emitResent).not.toHaveBeenCalled();
  });
});

describe('resendPartyInvite — a resend', () => {
  it('publishes with the resend’s audit id and the new expiry, naming the inviter of record', async () => {
    const result = await resendPartyInvite({ inviteId: INVITE_ID });

    expect(result).toEqual({ success: true, email: 'dana@northwind.com' });
    expect(mocks.resend).toHaveBeenCalledWith({ inviteId: INVITE_ID, actorUserId: ACTOR_ID });
    expect(mocks.publish).toHaveBeenCalledWith('party.member_invited', {
      correlationId: AUDIT_ID,
      inviteId: INVITE_ID,
      partyType: 'company',
      partyId: PARTY_ID,
      partyName: 'Northwind',
      recipientEmail: 'dana@northwind.com',
      inviterName: 'Sam Okafor',
      expiresAt: NEW_EXPIRY.toISOString(),
    });
  });

  it('adds the in-app recipient when the address has an account', async () => {
    mocks.findAccountsByEmails.mockResolvedValue([
      { userId: ACCOUNT_ID, email: 'dana@northwind.com' },
    ]);

    await resendPartyInvite({ inviteId: INVITE_ID });

    expect(mocks.publish).toHaveBeenCalledWith(
      'party.member_invited',
      expect.objectContaining({ userId: ACCOUNT_ID })
    );
  });

  it('counts the whole days since the previous send', async () => {
    await resendPartyInvite({ inviteId: INVITE_ID });

    expect(mocks.emitResent).toHaveBeenCalledWith({
      partyType: 'company',
      daysWaiting: 5,
      actorUserId: ACTOR_ID,
    });
  });

  it('names an agency from its summary and revalidates the expert settings surface', async () => {
    mocks.findById.mockResolvedValue(invite({ partyType: 'agency' }));

    await resendPartyInvite({ inviteId: INVITE_ID });

    expect(mocks.publish).toHaveBeenCalledWith(
      'party.member_invited',
      expect.objectContaining({ partyType: 'agency', partyName: 'CloudPeak' })
    );
    expect(mocks.revalidatePath).toHaveBeenCalledWith('/expert/settings');
  });

  it('logs the resend without the address and revalidates the team page', async () => {
    await resendPartyInvite({ inviteId: INVITE_ID });

    expect(log.info).toHaveBeenCalledWith('Party invite resent', {
      inviteId: INVITE_ID,
      partyType: 'company',
      partyId: PARTY_ID,
      actorUserId: ACTOR_ID,
    });
    expect(mocks.revalidatePath).toHaveBeenCalledWith('/settings/team');
  });

  it('still succeeds, with a warning, when a post-commit effect fails', async () => {
    mocks.findNameById.mockRejectedValue(new Error('db blip'));

    expect(await resendPartyInvite({ inviteId: INVITE_ID })).toEqual({
      success: true,
      email: 'dana@northwind.com',
    });
    expect(log.warn).toHaveBeenCalledWith(
      'Party invite resend side effects failed',
      expect.objectContaining({ inviteId: INVITE_ID })
    );
  });

  it('returns the retry copy, and logs an error, when the write throws', async () => {
    mocks.resend.mockRejectedValue(new Error('db down'));

    expect(await resendPartyInvite({ inviteId: INVITE_ID })).toEqual({
      success: false,
      error: "We couldn't resend that invite. Nothing went out, so try again.",
    });
    expect(log.error).toHaveBeenCalledWith(
      'Failed to resend party invite',
      expect.objectContaining({ inviteId: INVITE_ID, error: 'db down' })
    );
  });
});
