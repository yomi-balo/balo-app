import { describe, it, expect, vi, beforeEach } from 'vitest';

const mocks = vi.hoisted(() => ({ evaluate: vi.fn(), listMemberUserIds: vi.fn() }));

vi.mock('@balo/db', () => ({
  partyMembershipsRepository: { listMemberUserIds: mocks.listMemberUserIds },
}));
vi.mock('./evaluate-invite', () => ({ evaluateInvite: mocks.evaluate }));

import { loadInviteAcceptView, toInvitedCompanyView } from './accept-view';

const USER_ID = '11111111-1111-4111-8111-111111111111';
const PARTY_ID = '22222222-2222-4222-8222-222222222222';
const INVITE_ID = '33333333-3333-4333-8333-333333333333';
const SENT = new Date('2026-12-01T00:00:00.000Z');
const EXPIRES = new Date('2026-12-31T00:00:00.000Z');

function evaluation(state: string, over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    state,
    invite: {
      id: INVITE_ID,
      partyId: PARTY_ID,
      email: 'dana@northwind.com',
      lastSentAt: SENT,
      expiresAt: EXPIRES,
      inviterFirstName: 'Riley',
      inviterLastName: 'Chen',
    },
    companyName: 'Northwind',
    user: { email: 'someone@else.com' },
    ...over,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.listMemberUserIds.mockResolvedValue(['a', 'b', 'c']);
});

describe('loadInviteAcceptView', () => {
  it('maps ready to the company card, counting live member ids', async () => {
    mocks.evaluate.mockResolvedValue(evaluation('ready'));

    expect(await loadInviteAcceptView({ id: USER_ID }, INVITE_ID)).toEqual({
      state: 'ready',
      email: 'dana@northwind.com',
      inviteId: INVITE_ID,
      companyName: 'Northwind',
      inviterName: 'Riley Chen',
      teammateCount: 3,
      expiresAt: EXPIRES.toISOString(),
    });
    expect(mocks.listMemberUserIds).toHaveBeenCalledWith('company', PARTY_ID);
  });

  it('maps other to a masked address and the signed-in address', async () => {
    mocks.evaluate.mockResolvedValue(evaluation('other'));

    const view = await loadInviteAcceptView({ id: USER_ID }, INVITE_ID);

    expect(view).toEqual({
      state: 'other',
      maskedEmail: 'd••••••@northwind.com',
      signedInAs: 'someone@else.com',
      inviteId: INVITE_ID,
    });
  });

  it('maps unverified to the address and its expiry', async () => {
    mocks.evaluate.mockResolvedValue(evaluation('unverified'));

    expect(await loadInviteAcceptView({ id: USER_ID }, INVITE_ID)).toEqual({
      state: 'unverified',
      email: 'dana@northwind.com',
      expiresAt: EXPIRES.toISOString(),
    });
  });

  it('maps already to the company and its workspace key', async () => {
    mocks.evaluate.mockResolvedValue(evaluation('already'));

    expect(await loadInviteAcceptView({ id: USER_ID }, INVITE_ID)).toEqual({
      state: 'already',
      companyName: 'Northwind',
      workspaceKey: `company:${PARTY_ID}`,
    });
  });

  it('maps expired to the inviter, their first name and the send date', async () => {
    mocks.evaluate.mockResolvedValue(evaluation('expired'));

    expect(await loadInviteAcceptView({ id: USER_ID }, INVITE_ID)).toEqual({
      state: 'expired',
      companyName: 'Northwind',
      inviterName: 'Riley Chen',
      inviterFirstName: 'Riley',
      sentAt: SENT.toISOString(),
    });
  });

  it('falls back when the inviter has no name', async () => {
    const base = evaluation('expired');
    mocks.evaluate.mockResolvedValue({
      ...base,
      invite: { ...(base.invite as object), inviterFirstName: null, inviterLastName: null },
    });

    expect(await loadInviteAcceptView({ id: USER_ID }, INVITE_ID)).toMatchObject({
      inviterName: 'A teammate',
      inviterFirstName: 'a teammate',
    });
  });

  it('maps closed, with or without an invite, to closed', async () => {
    mocks.evaluate.mockResolvedValue(evaluation('closed'));
    expect(await loadInviteAcceptView({ id: USER_ID }, INVITE_ID)).toEqual({ state: 'closed' });

    mocks.evaluate.mockResolvedValue({ state: 'closed', user: { email: '' } });
    expect(await loadInviteAcceptView({ id: USER_ID }, INVITE_ID)).toEqual({ state: 'closed' });
  });

  it('does not catch a failed read', async () => {
    mocks.evaluate.mockRejectedValue(new Error('db down'));

    await expect(loadInviteAcceptView({ id: USER_ID }, INVITE_ID)).rejects.toThrow('db down');
  });
});

describe('toInvitedCompanyView', () => {
  it('is null for an evaluation with no invite', async () => {
    expect(await toInvitedCompanyView({ state: 'closed', user: { email: '' } })).toBeNull();
    expect(mocks.listMemberUserIds).not.toHaveBeenCalled();
  });
});
