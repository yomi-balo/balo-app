import { describe, it, expect, vi, beforeEach } from 'vitest';
import { log } from '@/lib/logging';

// @balo/db is mocked (repos only); @/lib/authz, @balo/shared/authz and @balo/shared/parties are
// REAL, so the gate resolves through the real capability map (owner and admin hold manage_members).

const mocks = vi.hoisted(() => ({
  getMemberRole: vi.fn(),
  listMemberUserIds: vi.fn(),
  findLiveMemberEmails: vi.fn(),
  listWaitingForParty: vi.fn(),
  createMany: vi.fn(),
  findAccountsByEmails: vi.fn(),
  findNameById: vi.fn(),
  getSummaryById: vi.fn(),
  loadEligibility: vi.fn(),
  requireUser: vi.fn(),
  publish: vi.fn(),
  emitSent: vi.fn(),
  revalidatePath: vi.fn(),
}));

vi.mock('@balo/db', () => ({
  partyMembershipsRepository: {
    getMemberRole: mocks.getMemberRole,
    listMemberUserIds: mocks.listMemberUserIds,
  },
  partyInvitesRepository: {
    findLiveMemberEmails: mocks.findLiveMemberEmails,
    listWaitingForParty: mocks.listWaitingForParty,
    createMany: mocks.createMany,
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
  emitInvitesSent: (...a: unknown[]) => mocks.emitSent(...a),
}));
vi.mock('next/cache', () => ({ revalidatePath: (...a: unknown[]) => mocks.revalidatePath(...a) }));

import { sendPartyInvites } from './send-party-invites';

const PARTY_ID = '11111111-1111-4111-8111-111111111111';
const ACTOR_ID = '33333333-3333-4333-8333-333333333333';
const ACCOUNT_ID = '44444444-4444-4444-8444-444444444444';
const AUDIT_A = '55555555-5555-4555-8555-555555555555';
const AUDIT_B = '66666666-6666-4666-8666-666666666666';

function input(over: Record<string, unknown> = {}) {
  return {
    partyType: 'company' as const,
    partyId: PARTY_ID,
    emails: ['dana@northwind.com'],
    ...over,
  };
}

function created(emails: string[]): Record<string, unknown> {
  return {
    outcome: 'created',
    invites: emails.map((email, index) => ({
      id: `invite-${index}`,
      email,
      expiresAt: new Date(Date.now() + 30 * 86_400_000),
      auditEventId: index === 0 ? AUDIT_A : AUDIT_B,
    })),
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.requireUser.mockResolvedValue({ id: ACTOR_ID, firstName: 'Riley', lastName: 'Chen' });
  mocks.getMemberRole.mockResolvedValue('admin');
  mocks.loadEligibility.mockResolvedValue({
    eligible: true,
    domains: ['northwind.com'],
    joinMode: 'request',
  });
  mocks.findLiveMemberEmails.mockResolvedValue([]);
  mocks.listWaitingForParty.mockResolvedValue([]);
  mocks.createMany.mockImplementation(async (arg: { emails: string[] }) => created(arg.emails));
  mocks.findAccountsByEmails.mockResolvedValue([]);
  mocks.listMemberUserIds.mockResolvedValue([ACTOR_ID, 'u-2']);
  mocks.findNameById.mockResolvedValue({ id: PARTY_ID, name: 'Northwind' });
  mocks.getSummaryById.mockResolvedValue({ id: PARTY_ID, name: 'CloudPeak', memberCount: 3 });
  mocks.publish.mockResolvedValue(undefined);
});

describe('sendPartyInvites — gates', () => {
  it('refuses a signed-out caller', async () => {
    mocks.requireUser.mockRejectedValue(new Error('no session'));
    expect(await sendPartyInvites(input())).toEqual({
      success: false,
      error: 'You must be signed in to do this.',
    });
    expect(mocks.createMany).not.toHaveBeenCalled();
  });

  it('refuses a non-manager BEFORE any party read', async () => {
    mocks.getMemberRole.mockResolvedValue('member');

    expect(await sendPartyInvites(input())).toEqual({
      success: false,
      error: 'You do not have permission to do this.',
    });
    expect(mocks.loadEligibility).not.toHaveBeenCalled();
    expect(mocks.findLiveMemberEmails).not.toHaveBeenCalled();
    expect(mocks.listWaitingForParty).not.toHaveBeenCalled();
    expect(mocks.createMany).not.toHaveBeenCalled();
  });

  it('refuses someone who is not on the team at all', async () => {
    mocks.getMemberRole.mockResolvedValue(undefined);
    expect((await sendPartyInvites(input())).success).toBe(false);
    expect(mocks.createMany).not.toHaveBeenCalled();
  });

  it('gates on the capability of the party named in the input', async () => {
    await sendPartyInvites(input({ partyType: 'agency' }));
    expect(mocks.getMemberRole).toHaveBeenCalledWith('agency', PARTY_ID, ACTOR_ID);
  });

  it.each([
    ['a non-uuid party', { partyId: 'nope' }],
    ['an unknown party type', { partyType: 'team' }],
    ['no addresses', { emails: [] }],
    ['21 addresses', { emails: Array.from({ length: 21 }, (_, i) => `p${i}@northwind.com`) }],
    ['an over-long address', { emails: [`${'a'.repeat(250)}@northwind.com`] }],
    ['a non-string address', { emails: [42] }],
  ])('rejects %s as invalid input', async (_label, over) => {
    expect(await sendPartyInvites(input(over))).toEqual({
      success: false,
      error: 'Invalid request.',
    });
    expect(mocks.getMemberRole).not.toHaveBeenCalled();
    expect(mocks.createMany).not.toHaveBeenCalled();
  });

  it('accepts exactly 20 addresses', async () => {
    const emails = Array.from({ length: 20 }, (_, i) => `p${i}@northwind.com`);
    const result = await sendPartyInvites(input({ emails }));
    expect(result.success).toBe(true);
  });

  it('refuses a party that cannot invite, without reading its members', async () => {
    mocks.loadEligibility.mockResolvedValue({ eligible: false });

    expect(await sendPartyInvites(input())).toEqual({
      success: false,
      error: 'Invites need an email domain your team holds. Contact Balo support to add one.',
    });
    expect(mocks.findLiveMemberEmails).not.toHaveBeenCalled();
    expect(mocks.createMany).not.toHaveBeenCalled();
  });
});

describe('sendPartyInvites — refusals', () => {
  it('names a malformed address', async () => {
    const result = await sendPartyInvites(input({ emails: ['dana@northwind'] }));
    expect(result).toMatchObject({ success: false, reason: 'malformed' });
    if (!result.success) expect(result.error).toContain('dana@northwind');
    expect(mocks.createMany).not.toHaveBeenCalled();
  });

  it('names an address outside the team domains, and sends nothing even with valid ones beside it', async () => {
    const result = await sendPartyInvites(
      input({ emails: ['a@northwind.com', 'b@elsewhere.com', 'c@northwind.com'] })
    );
    expect(result).toMatchObject({ success: false, reason: 'outside_domain' });
    if (!result.success) {
      expect(result.error).toContain('b@elsewhere.com');
      expect(result.error).toContain('@northwind.com');
    }
    expect(mocks.createMany).not.toHaveBeenCalled();
    expect(mocks.publish).not.toHaveBeenCalled();
  });

  it('names a member who is already on the team', async () => {
    mocks.findLiveMemberEmails.mockResolvedValue([
      { email: 'dana@northwind.com', firstName: 'Dana', lastName: 'Reyes' },
    ]);

    const result = await sendPartyInvites(input());

    expect(result).toEqual({
      success: false,
      error: 'Dana Reyes is already on the team.',
      reason: 'already_member',
    });
    expect(mocks.createMany).not.toHaveBeenCalled();
  });

  it('names an address that already has an invite waiting', async () => {
    mocks.listWaitingForParty.mockResolvedValue([{ email: 'dana@northwind.com' }]);

    const result = await sendPartyInvites(input());

    expect(result).toMatchObject({ success: false, reason: 'already_invited' });
    if (!result.success) expect(result.error).toContain('dana@northwind.com');
    expect(mocks.createMany).not.toHaveBeenCalled();
  });

  it('returns the same inline copy when the repository loses a race on an address', async () => {
    mocks.createMany.mockResolvedValue({ outcome: 'already_invited', email: 'dana@northwind.com' });

    const result = await sendPartyInvites(input());

    expect(result).toMatchObject({ success: false, reason: 'already_invited' });
    if (!result.success) expect(result.error).toContain('dana@northwind.com');
    expect(mocks.publish).not.toHaveBeenCalled();
    expect(mocks.emitSent).not.toHaveBeenCalled();
  });
});

describe('sendPartyInvites — a send', () => {
  it('normalises the addresses before checking and writing them', async () => {
    const result = await sendPartyInvites(
      input({ emails: [' Dana@Northwind.com, dana@northwind.com ;Sam@northwind.com'] })
    );

    expect(mocks.createMany).toHaveBeenCalledWith({
      partyType: 'company',
      partyId: PARTY_ID,
      emails: ['dana@northwind.com', 'sam@northwind.com'],
      invitedByUserId: ACTOR_ID,
    });
    expect(result).toEqual({ success: true, sent: ['dana@northwind.com', 'sam@northwind.com'] });
  });

  it('publishes one notification per address; userId only for an address with an account', async () => {
    mocks.findAccountsByEmails.mockResolvedValue([
      { userId: ACCOUNT_ID, email: 'dana@northwind.com' },
    ]);

    await sendPartyInvites(input({ emails: ['dana@northwind.com', 'sam@northwind.com'] }));

    expect(mocks.findAccountsByEmails).toHaveBeenCalledTimes(1);
    expect(mocks.publish).toHaveBeenCalledTimes(2);
    const [withAccount, withoutAccount] = mocks.publish.mock.calls.map(
      (call) => call[1] as Record<string, unknown>
    );
    expect(withAccount).toMatchObject({
      correlationId: AUDIT_A,
      partyType: 'company',
      partyId: PARTY_ID,
      partyName: 'Northwind',
      recipientEmail: 'dana@northwind.com',
      inviterName: 'Riley Chen',
      userId: ACCOUNT_ID,
    });
    expect(withoutAccount).toMatchObject({
      correlationId: AUDIT_B,
      recipientEmail: 'sam@northwind.com',
    });
    expect(withoutAccount).not.toHaveProperty('userId');
    expect(mocks.publish.mock.calls[0]?.[0]).toBe('party.member_invited');
  });

  it('counts the send for a company with its join mode and the live member count', async () => {
    await sendPartyInvites(input({ emails: ['a@northwind.com', 'b@northwind.com'] }));

    expect(mocks.emitSent).toHaveBeenCalledWith({
      partyType: 'company',
      inviteCount: 2,
      joinMode: 'request',
      memberCount: 2,
      surface: 'team',
      actorUserId: ACTOR_ID,
    });
  });

  it('carries the request_sent surface into the analytics event', async () => {
    await sendPartyInvites({ ...input(), surface: 'request_sent' });

    expect(mocks.emitSent).toHaveBeenCalledWith(
      expect.objectContaining({ surface: 'request_sent' })
    );
  });

  it('refuses an unknown surface', async () => {
    const result = await sendPartyInvites({
      ...input(),
      surface: 'elsewhere',
    } as unknown as Parameters<typeof sendPartyInvites>[0]);

    expect(result).toEqual({ success: false, error: 'Invalid request.' });
    expect(mocks.createMany).not.toHaveBeenCalled();
  });

  it('counts an agency send with a null join mode and names the agency', async () => {
    await sendPartyInvites(input({ partyType: 'agency' }));

    expect(mocks.emitSent).toHaveBeenCalledWith(
      expect.objectContaining({ partyType: 'agency', joinMode: null })
    );
    expect(mocks.publish).toHaveBeenCalledWith(
      'party.member_invited',
      expect.objectContaining({ partyType: 'agency', partyName: 'CloudPeak' })
    );
  });

  it('falls back to "A teammate" for an actor with no name', async () => {
    mocks.requireUser.mockResolvedValue({ id: ACTOR_ID, firstName: null, lastName: null });

    await sendPartyInvites(input());

    expect(mocks.publish).toHaveBeenCalledWith(
      'party.member_invited',
      expect.objectContaining({ inviterName: 'A teammate' })
    );
  });

  it('logs the count, never the addresses, and revalidates the right surface', async () => {
    await sendPartyInvites(input());
    expect(log.info).toHaveBeenCalledWith('Party invites sent', {
      partyType: 'company',
      partyId: PARTY_ID,
      count: 1,
      actorUserId: ACTOR_ID,
    });
    expect(mocks.revalidatePath).toHaveBeenCalledWith('/settings/team');

    await sendPartyInvites(input({ partyType: 'agency' }));
    expect(mocks.revalidatePath).toHaveBeenCalledWith('/expert/settings');
  });

  it('still reports success, with a warning, when a post-commit effect fails', async () => {
    mocks.findAccountsByEmails.mockRejectedValue(new Error('db blip'));

    const result = await sendPartyInvites(input());

    expect(result).toEqual({ success: true, sent: ['dana@northwind.com'] });
    expect(log.warn).toHaveBeenCalledWith(
      'Party invite side effects failed',
      expect.objectContaining({ partyId: PARTY_ID, count: 1, error: 'db blip' })
    );
    expect(mocks.revalidatePath).toHaveBeenCalled();
  });
});

describe('sendPartyInvites — failures', () => {
  it('says nothing went out, singular, when the write throws for one address', async () => {
    mocks.createMany.mockRejectedValue(new Error('db down'));

    expect(await sendPartyInvites(input())).toEqual({
      success: false,
      error: "We couldn't send that invite. Nothing went out, so try again.",
    });
    expect(log.error).toHaveBeenCalledWith(
      'Failed to send party invites',
      expect.objectContaining({ partyId: PARTY_ID, count: 1, error: 'db down' })
    );
  });

  it('says it in the plural for several addresses', async () => {
    mocks.createMany.mockRejectedValue(new Error('db down'));

    const result = await sendPartyInvites(
      input({ emails: ['a@northwind.com', 'b@northwind.com'] })
    );

    expect(result).toEqual({
      success: false,
      error: "We couldn't send those invites. Nothing went out, so try again.",
    });
  });
});
