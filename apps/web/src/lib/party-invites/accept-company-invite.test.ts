import { describe, it, expect, vi, beforeEach } from 'vitest';
import { log } from '@/lib/logging';

const mocks = vi.hoisted(() => ({
  evaluate: vi.fn(),
  accept: vi.fn(),
  publish: vi.fn(),
  emitAccepted: vi.fn(),
  track: vi.fn(),
}));

vi.mock('@balo/db', () => ({
  partyInvitesRepository: {
    acceptForCompany: mocks.accept,
    joinRoleOf: (row: { grantsRole?: string }) => (row.grantsRole === 'owner' ? 'owner' : 'member'),
  },
}));
vi.mock('@/lib/analytics/server', () => ({
  trackServerAndFlush: (...a: unknown[]) => mocks.track(...a),
  PROPOSAL_SHARING_SERVER_EVENTS: { COMPANY_CLAIMED: 'company_claimed' },
}));
vi.mock('./evaluate-invite', () => ({ evaluateInvite: mocks.evaluate }));
vi.mock('@/lib/notifications/publish', () => ({
  publishNotificationEvent: (...a: unknown[]) => mocks.publish(...a),
}));
vi.mock('@/lib/analytics/party-invites', () => ({
  emitInviteAccepted: (...a: unknown[]) => mocks.emitAccepted(...a),
}));

import { acceptCompanyInvite } from './accept-company-invite';

const USER_ID = '11111111-1111-4111-8111-111111111111';
const PARTY_ID = '22222222-2222-4222-8222-222222222222';
const INVITE_ID = '33333333-3333-4333-8333-333333333333';
const AUDIT_ID = '44444444-4444-4444-8444-444444444444';
const DAY_MS = 86_400_000;

function evaluation(state: string): Record<string, unknown> {
  return {
    state,
    invite: {
      id: INVITE_ID,
      partyId: PARTY_ID,
      lastSentAt: new Date(Date.now() - 3 * DAY_MS - 1000),
      createdAt: new Date(Date.now() - 5 * DAY_MS - 1000),
      inviterFirstName: 'Riley',
      inviterLastName: 'Chen',
    },
    companyName: 'Northwind',
    joinMode: 'request',
    user: { email: 'dana@northwind.com' },
  };
}

function joined(resolvedJoinRequestId: string | null = null): Record<string, unknown> {
  return {
    outcome: 'joined',
    membershipId: 'm-1',
    auditEventId: AUDIT_ID,
    invite: { id: INVITE_ID },
    resolvedJoinRequestId,
  };
}

const actor = { id: USER_ID };

beforeEach(() => {
  vi.clearAllMocks();
  mocks.evaluate.mockResolvedValue(evaluation('ready'));
  mocks.accept.mockResolvedValue(joined());
  mocks.publish.mockResolvedValue(undefined);
});

describe('acceptCompanyInvite — state gating', () => {
  const REFUSALS: [string, string][] = [
    ['closed', 'This invite is no longer open. Ask an admin on your team to send a new one.'],
    ['other', 'This invite is for a different account. Sign in with the address it was sent to.'],
    [
      'unverified',
      "Confirm your email address first. Write to support@getbalo.com from that address and we'll confirm it.",
    ],
    ['expired', 'This invite has expired. Ask an admin on your team to send a new one.'],
  ];

  it.each(REFUSALS)('refuses a %s invite without touching the repository', async (state, copy) => {
    mocks.evaluate.mockResolvedValue(evaluation(state));

    expect(await acceptCompanyInvite(actor, INVITE_ID, 'accept_screen')).toEqual({
      ok: false,
      error: copy,
    });
    expect(mocks.accept).not.toHaveBeenCalled();
    expect(mocks.publish).not.toHaveBeenCalled();
  });

  it('warns, without the addresses, when the account does not match', async () => {
    mocks.evaluate.mockResolvedValue(evaluation('other'));

    await acceptCompanyInvite(actor, INVITE_ID, 'accept_screen');

    expect(log.warn).toHaveBeenCalledWith(
      'Party invite refused: signed-in account does not match',
      { inviteId: INVITE_ID, userId: USER_ID }
    );
  });

  it('reads a closed evaluation that carries no invite as closed', async () => {
    mocks.evaluate.mockResolvedValue({ state: 'closed', user: { email: '' } });

    const result = await acceptCompanyInvite(actor, INVITE_ID, 'accept_screen');

    expect(result.ok).toBe(false);
    expect(mocks.accept).not.toHaveBeenCalled();
  });

  it('is a success with nothing written for someone already on the team', async () => {
    mocks.evaluate.mockResolvedValue(evaluation('already'));

    expect(await acceptCompanyInvite(actor, INVITE_ID, 'accept_screen')).toEqual({
      ok: true,
      joined: false,
      companyId: PARTY_ID,
      companyName: 'Northwind',
    });
    expect(mocks.accept).not.toHaveBeenCalled();
    expect(mocks.publish).not.toHaveBeenCalled();
    expect(mocks.emitAccepted).not.toHaveBeenCalled();
  });

  it('calls the repository once, for the ready state, with the stored address', async () => {
    await acceptCompanyInvite(actor, INVITE_ID, 'accept_screen');

    expect(mocks.accept).toHaveBeenCalledTimes(1);
    expect(mocks.accept).toHaveBeenCalledWith(
      { inviteId: INVITE_ID, userId: USER_ID, email: 'dana@northwind.com' },
      expect.any(Date)
    );
  });
});

describe('acceptCompanyInvite — repository outcomes', () => {
  it('a lost race to another accept is a success with nothing published', async () => {
    mocks.accept.mockResolvedValue({ outcome: 'already_member' });

    expect(await acceptCompanyInvite(actor, INVITE_ID, 'accept_screen')).toMatchObject({
      ok: true,
      joined: false,
    });
    expect(mocks.publish).not.toHaveBeenCalled();
  });

  it.each([
    ['not_found', 'This invite is no longer open.'],
    ['email_mismatch', 'This invite is for a different account.'],
    ['expired', 'This invite has expired.'],
  ])('maps a %s refusal to its copy', async (outcome, copy) => {
    mocks.accept.mockResolvedValue({ outcome });

    const result = await acceptCompanyInvite(actor, INVITE_ID, 'accept_screen');

    expect(result).toMatchObject({ ok: false });
    if (!result.ok) expect(result.error).toContain(copy);
    expect(mocks.publish).not.toHaveBeenCalled();
  });
});

describe('acceptCompanyInvite — a join', () => {
  it('publishes the notification with the audit id as its correlation id', async () => {
    const result = await acceptCompanyInvite(actor, INVITE_ID, 'accept_screen');

    expect(result).toEqual({
      ok: true,
      joined: true,
      companyId: PARTY_ID,
      companyName: 'Northwind',
    });
    expect(mocks.publish).toHaveBeenCalledWith('party.invite_accepted', {
      correlationId: AUDIT_ID,
      partyType: 'company',
      partyId: PARTY_ID,
      partyName: 'Northwind',
      userId: USER_ID,
      inviterName: 'Riley Chen',
    });
  });

  it('falls back to "A teammate" when the inviter has no name', async () => {
    const base = evaluation('ready');
    mocks.evaluate.mockResolvedValue({
      ...base,
      invite: {
        ...(base.invite as object),
        inviterFirstName: null,
        inviterLastName: null,
      },
    });

    await acceptCompanyInvite(actor, INVITE_ID, 'accept_screen');

    expect(mocks.publish).toHaveBeenCalledWith(
      'party.invite_accepted',
      expect.objectContaining({ inviterName: 'A teammate' })
    );
  });

  it('counts the accept: days waiting, had_account from the screen, no pending request', async () => {
    await acceptCompanyInvite(actor, INVITE_ID, 'accept_screen');

    expect(mocks.emitAccepted).toHaveBeenCalledWith({
      partyType: 'company',
      joinMode: 'request',
      daysWaiting: 3,
      hadAccount: true,
      hadPendingRequest: false,
      joinerUserId: USER_ID,
    });
  });

  it('reports had_pending_request when the accept resolved a join request', async () => {
    mocks.accept.mockResolvedValue(joined('request-1'));

    await acceptCompanyInvite(actor, INVITE_ID, 'accept_screen');

    expect(mocks.emitAccepted).toHaveBeenCalledWith(
      expect.objectContaining({ hadPendingRequest: true })
    );
  });

  it('reports had_account false from the onboarding path', async () => {
    await acceptCompanyInvite(actor, INVITE_ID, 'onboarding');

    expect(mocks.emitAccepted).toHaveBeenCalledWith(expect.objectContaining({ hadAccount: false }));
  });

  it('reports had_account false from the account-creation path', async () => {
    await acceptCompanyInvite(actor, INVITE_ID, 'account_creation');

    expect(mocks.emitAccepted).toHaveBeenCalledWith(expect.objectContaining({ hadAccount: false }));
  });

  it('does not report a company claim for a member invite', async () => {
    await acceptCompanyInvite(actor, INVITE_ID, 'accept_screen');

    expect(mocks.track).not.toHaveBeenCalled();
  });

  it('reports a company claim, with whole days since setup, for an owner invite', async () => {
    const base = evaluation('ready');
    mocks.evaluate.mockResolvedValue({
      ...base,
      invite: { ...(base.invite as object), grantsRole: 'owner' },
    });

    await acceptCompanyInvite(actor, INVITE_ID, 'accept_screen');

    expect(mocks.track).toHaveBeenCalledWith('company_claimed', {
      days_since_setup: 5,
      distinct_id: USER_ID,
    });
    expect(log.info).toHaveBeenCalledWith('Company claimed', {
      companyId: PARTY_ID,
      userId: USER_ID,
    });
  });

  it('logs the join without the address', async () => {
    await acceptCompanyInvite(actor, INVITE_ID, 'accept_screen');

    expect(log.info).toHaveBeenCalledWith(
      'Party invite accepted',
      expect.not.objectContaining({ email: expect.anything() })
    );
    expect(log.info).toHaveBeenCalledWith(
      'Party invite accepted',
      expect.objectContaining({ inviteId: INVITE_ID, hadPendingRequest: false })
    );
  });

  it('swallows a side-effect failure: still ok, with a warning', async () => {
    mocks.publish.mockRejectedValue(new Error('queue down'));

    const result = await acceptCompanyInvite(actor, INVITE_ID, 'accept_screen');

    expect(result).toMatchObject({ ok: true, joined: true });
    expect(log.warn).toHaveBeenCalledWith(
      'Party invite accept side effects failed',
      expect.objectContaining({ inviteId: INVITE_ID, error: 'queue down' })
    );
    expect(log.error).not.toHaveBeenCalled();
  });
});

describe('acceptCompanyInvite — failures', () => {
  it('returns the connection copy, naming the company, when the write throws', async () => {
    mocks.accept.mockRejectedValue(new Error('db down'));

    expect(await acceptCompanyInvite(actor, INVITE_ID, 'accept_screen')).toEqual({
      ok: false,
      error: "We couldn't add you to Northwind. Check your connection and try again.",
    });
    expect(log.error).toHaveBeenCalledWith(
      'Failed to accept party invite',
      expect.objectContaining({ inviteId: INVITE_ID, userId: USER_ID, error: 'db down' })
    );
  });

  it('uses a generic team name when the evaluation itself throws', async () => {
    mocks.evaluate.mockRejectedValue(new Error('db down'));

    expect(await acceptCompanyInvite(actor, INVITE_ID, 'accept_screen')).toEqual({
      ok: false,
      error: "We couldn't add you to that team. Check your connection and try again.",
    });
  });
});
