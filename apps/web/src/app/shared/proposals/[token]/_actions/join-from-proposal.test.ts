import { describe, it, expect, vi, beforeEach } from 'vitest';
import { log } from '@/lib/logging';

const mocks = vi.hoisted(() => ({
  requireOnboarded: vi.fn(),
  getSession: vi.fn(),
  impersonated: vi.fn(),
  accountRefusal: vi.fn(),
  resolveLink: vi.fn(),
  standing: vi.fn(),
  refuseOutsider: vi.fn(),
  findOrCreateMembership: vi.fn(),
  findOrCreatePending: vi.fn(),
  switchWorkspace: vi.fn(),
  runAccept: vi.fn(),
  publish: vi.fn(),
  track: vi.fn(),
}));

vi.mock('@balo/db', () => ({
  partyMembershipsRepository: { findOrCreateDomainMembership: mocks.findOrCreateMembership },
  partyJoinRequestsRepository: { findOrCreatePending: mocks.findOrCreatePending },
}));
vi.mock('@/lib/auth/session', () => ({
  requireOnboardedUser: mocks.requireOnboarded,
  getSession: mocks.getSession,
}));
vi.mock('@/lib/auth/impersonation', () => ({ isImpersonatedSession: mocks.impersonated }));
vi.mock('@/lib/auth/account-liveness', () => ({ accountRefusalFor: mocks.accountRefusal }));
vi.mock('@/lib/analytics/server', () => ({
  trackServerAndFlush: (...a: unknown[]) => mocks.track(...a),
  PROPOSAL_SHARING_SERVER_EVENTS: { COLLEAGUE_JOINED: 'proposal_colleague_joined' },
}));
vi.mock('@/lib/notifications/publish', () => ({
  publishNotificationEvent: (...a: unknown[]) => mocks.publish(...a),
}));
vi.mock('@/lib/workspaces/switch-workspace', () => ({ switchWorkspace: mocks.switchWorkspace }));
vi.mock('@/lib/proposal-contact/resolve-contact-link', () => ({
  resolveLiveContactLink: mocks.resolveLink,
}));
vi.mock('@/lib/proposal-contact/viewer-standing', () => ({
  resolveProposalViewerStanding: mocks.standing,
  refuseOutsider: mocks.refuseOutsider,
}));
vi.mock('@/app/(dashboard)/projects/[requestId]/_actions/_shared/accept-proposal-core', () => ({
  runAcceptProposal: mocks.runAccept,
}));

import { joinCompanyFromProposal, requestToJoinFromProposal } from './join-from-proposal';

const TOKEN = 'a'.repeat(43);
const REQUEST_ID = '22222222-2222-4222-8222-222222222222';
const REL_ID = '33333333-3333-4333-8333-333333333333';
const COMPANY_ID = '44444444-4444-4444-8444-444444444444';
const PROPOSAL_ID = '55555555-5555-4555-8555-555555555555';
const SESSION_USER = { id: 'user-sam', email: 'sam@northwind.io', onboardingCompleted: true };
const SWITCHED_USER = { ...SESSION_USER, companyId: COMPANY_ID };

const JOIN_AND_ACCEPT = {
  token: TOKEN,
  action: 'accept',
  accept: true,
  termsAgreed: true,
} as const;
const JOIN_ONLY = { token: TOKEN, action: 'accept', accept: false } as const;

function colleague(mode: 'auto' | 'request'): Record<string, unknown> {
  return { kind: 'colleague', mode, pendingRequest: false };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.requireOnboarded.mockResolvedValue(SESSION_USER);
  mocks.impersonated.mockReturnValue(false);
  mocks.accountRefusal.mockResolvedValue(null);
  mocks.resolveLink.mockResolvedValue({
    link: { recipientEmail: 'dana@gmail.com' },
    request: { id: REQUEST_ID, companyId: COMPANY_ID },
    relationship: { id: REL_ID },
    proposal: { id: PROPOSAL_ID, status: 'submitted' },
  });
  mocks.standing.mockResolvedValue(colleague('auto'));
  mocks.refuseOutsider.mockReturnValue(false);
  mocks.findOrCreateMembership.mockResolvedValue({ outcome: 'joined', membershipId: 'm-1' });
  mocks.findOrCreatePending.mockResolvedValue({ outcome: 'created', request: { id: 'jr-1' } });
  mocks.getSession.mockResolvedValue({ user: SWITCHED_USER });
  mocks.switchWorkspace.mockResolvedValue({ ok: true, changed: true });
  mocks.runAccept.mockResolvedValue({ success: true });
  mocks.publish.mockResolvedValue(undefined);
});

describe('shared preamble', () => {
  it.each([
    ['joinCompanyFromProposal', () => joinCompanyFromProposal(JOIN_AND_ACCEPT)],
    [
      'requestToJoinFromProposal',
      () => requestToJoinFromProposal({ token: TOKEN, action: 'accept' }),
    ],
  ])('%s refuses with sign_in_required when there is no onboarded session', async (_n, call) => {
    mocks.requireOnboarded.mockRejectedValue(new Error('Unauthorized'));

    expect(await call()).toMatchObject({ ok: false, error: 'sign_in_required' });
    expect(mocks.resolveLink).not.toHaveBeenCalled();
  });

  it.each([
    ['joinCompanyFromProposal', () => joinCompanyFromProposal(JOIN_AND_ACCEPT)],
    [
      'requestToJoinFromProposal',
      () => requestToJoinFromProposal({ token: TOKEN, action: 'accept' }),
    ],
  ])('%s refuses an impersonated session before any write', async (_n, call) => {
    mocks.impersonated.mockReturnValue(true);

    expect(await call()).toMatchObject({ ok: false, error: 'failed' });
    expect(mocks.findOrCreateMembership).not.toHaveBeenCalled();
    expect(mocks.findOrCreatePending).not.toHaveBeenCalled();
  });

  it('refuses a suspended account', async () => {
    mocks.accountRefusal.mockResolvedValue({ code: 'suspended' });

    expect(await joinCompanyFromProposal(JOIN_AND_ACCEPT)).toMatchObject({
      ok: false,
      error: 'sign_in_required',
    });
    expect(mocks.findOrCreateMembership).not.toHaveBeenCalled();
  });

  it('refuses a link that is no longer live', async () => {
    mocks.resolveLink.mockResolvedValue(null);

    expect(await joinCompanyFromProposal(JOIN_AND_ACCEPT)).toMatchObject({
      ok: false,
      error: 'link_not_active',
    });
  });

  it.each([
    ['joinCompanyFromProposal', () => joinCompanyFromProposal(JOIN_AND_ACCEPT)],
    [
      'requestToJoinFromProposal',
      () => requestToJoinFromProposal({ token: TOKEN, action: 'accept' }),
    ],
  ])('%s refuses an outsider through the shared gate, with no write', async (_n, call) => {
    mocks.standing.mockResolvedValue({ kind: 'outsider' });
    mocks.refuseOutsider.mockReturnValue(true);

    expect(await call()).toMatchObject({ ok: false, error: 'not_allowed' });
    expect(mocks.refuseOutsider).toHaveBeenCalledWith({ kind: 'outsider' }, 'accept', 'user-sam');
    expect(mocks.findOrCreateMembership).not.toHaveBeenCalled();
    expect(mocks.findOrCreatePending).not.toHaveBeenCalled();
    expect(mocks.runAccept).not.toHaveBeenCalled();
  });

  it('classifies the viewer against the link, not against anything the client sent', async () => {
    await joinCompanyFromProposal(JOIN_AND_ACCEPT);

    expect(mocks.standing).toHaveBeenCalledWith(SESSION_USER, {
      recipientEmail: 'dana@gmail.com',
      companyId: COMPANY_ID,
    });
  });
});

describe('joinCompanyFromProposal', () => {
  it('rejects malformed input', async () => {
    expect(await joinCompanyFromProposal({ ...JOIN_AND_ACCEPT, token: 'short' })).toMatchObject({
      ok: false,
      error: 'validation',
    });
  });

  it('rejects an accept flag on a non-accept action', async () => {
    expect(
      await joinCompanyFromProposal({ token: TOKEN, action: 'message', accept: true })
    ).toMatchObject({ ok: false, error: 'validation' });
  });

  it('joins, switches the workspace, then accepts with the switched user, in that order', async () => {
    const order: string[] = [];
    mocks.findOrCreateMembership.mockImplementation(() => {
      order.push('membership');
      return Promise.resolve({ outcome: 'joined', membershipId: 'm-1' });
    });
    mocks.switchWorkspace.mockImplementation(() => {
      order.push('switch');
      return Promise.resolve({ ok: true, changed: true });
    });
    mocks.runAccept.mockImplementation(() => {
      order.push('accept');
      return Promise.resolve({ success: true });
    });

    const result = await joinCompanyFromProposal(JOIN_AND_ACCEPT);

    expect(order).toEqual(['membership', 'switch', 'accept']);
    expect(mocks.findOrCreateMembership).toHaveBeenCalledWith({
      partyType: 'company',
      partyId: COMPANY_ID,
      userId: 'user-sam',
      actorUserId: 'user-sam',
    });
    expect(mocks.switchWorkspace).toHaveBeenCalledWith(
      SESSION_USER,
      `company:${COMPANY_ID}`,
      'domain_joined',
      { user: SWITCHED_USER }
    );
    expect(mocks.runAccept).toHaveBeenCalledWith(SWITCHED_USER, {
      requestId: REQUEST_ID,
      relationshipId: REL_ID,
      proposalId: PROPOSAL_ID,
    });
    expect(result).toEqual({
      ok: true,
      redirectTo: `/projects/${REQUEST_ID}?thread=${REL_ID}`,
    });
  });

  it('announces a fresh join once: notification, event and log', async () => {
    await joinCompanyFromProposal(JOIN_AND_ACCEPT);

    expect(mocks.publish).toHaveBeenCalledWith('party.member_joined_via_domain', {
      correlationId: 'm-1',
      partyType: 'company',
      partyId: COMPANY_ID,
      userId: 'user-sam',
    });
    expect(mocks.track).toHaveBeenCalledWith('proposal_colleague_joined', {
      join_mode: 'auto',
      then_accepted: true,
      distinct_id: 'user-sam',
    });
    expect(log.info).toHaveBeenCalledWith('Colleague joined from proposal', {
      userId: 'user-sam',
      companyId: COMPANY_ID,
      thenAccepted: true,
    });
  });

  it('does not announce a join that was already there', async () => {
    mocks.findOrCreateMembership.mockResolvedValue({
      outcome: 'already_member',
      membershipId: 'm-1',
    });

    await joinCompanyFromProposal(JOIN_AND_ACCEPT);

    expect(mocks.publish).not.toHaveBeenCalled();
    expect(mocks.track).not.toHaveBeenCalled();
    expect(mocks.runAccept).toHaveBeenCalled();
  });

  it('lets a member accept with no write and the deep-link switch', async () => {
    mocks.standing.mockResolvedValue({ kind: 'member' });

    const result = await joinCompanyFromProposal(JOIN_AND_ACCEPT);

    expect(mocks.findOrCreateMembership).not.toHaveBeenCalled();
    expect(mocks.switchWorkspace).toHaveBeenCalledWith(
      SESSION_USER,
      `company:${COMPANY_ID}`,
      'deep_link_auto',
      expect.anything()
    );
    expect(result).toMatchObject({ ok: true });
    expect(mocks.runAccept).toHaveBeenCalled();
  });

  it.each([
    ['a colleague in request mode', colleague('request')],
    ['a read-only colleague', { kind: 'read_only' }],
    ['a visitor who still has to onboard', { kind: 'needs_onboarding' }],
    ['the contact', { kind: 'contact' }],
  ])('refuses %s with no write', async (_name, standing) => {
    mocks.standing.mockResolvedValue(standing);

    expect(await joinCompanyFromProposal(JOIN_AND_ACCEPT)).toMatchObject({
      ok: false,
      error: 'not_allowed',
    });
    expect(mocks.findOrCreateMembership).not.toHaveBeenCalled();
    expect(mocks.switchWorkspace).not.toHaveBeenCalled();
  });

  it('refuses an accept without the terms ticked, before any write', async () => {
    expect(
      await joinCompanyFromProposal({ token: TOKEN, action: 'accept', accept: true })
    ).toMatchObject({ ok: false, error: 'terms_required' });
    expect(mocks.findOrCreateMembership).not.toHaveBeenCalled();
  });

  it('refuses an accept on a proposal that is no longer open, before any write', async () => {
    mocks.resolveLink.mockResolvedValue({
      link: { recipientEmail: 'dana@gmail.com' },
      request: { id: REQUEST_ID, companyId: COMPANY_ID },
      relationship: { id: REL_ID },
      proposal: { id: PROPOSAL_ID, status: 'accepted' },
    });

    expect(await joinCompanyFromProposal(JOIN_AND_ACCEPT)).toMatchObject({
      ok: false,
      error: 'not_open',
    });
    expect(mocks.findOrCreateMembership).not.toHaveBeenCalled();
  });

  it('joins without accepting and lands on the proposal page', async () => {
    const result = await joinCompanyFromProposal(JOIN_ONLY);

    expect(mocks.findOrCreateMembership).toHaveBeenCalled();
    expect(mocks.runAccept).not.toHaveBeenCalled();
    expect(mocks.track).toHaveBeenCalledWith(
      'proposal_colleague_joined',
      expect.objectContaining({ then_accepted: false })
    );
    expect(result).toEqual({
      ok: true,
      redirectTo: `/projects/${REQUEST_ID}/proposal/${REL_ID}`,
    });
  });

  it('joins for another action and lands on that action', async () => {
    const result = await joinCompanyFromProposal({
      token: TOKEN,
      action: 'message',
      accept: false,
    });

    expect(result).toEqual({
      ok: true,
      redirectTo: `/projects/${REQUEST_ID}?thread=${REL_ID}&open=message`,
    });
  });

  it('keeps the membership and sends the visitor to the accept page when the accept fails', async () => {
    mocks.runAccept.mockResolvedValue({
      success: false,
      error: 'This proposal can no longer be accepted.',
    });

    const result = await joinCompanyFromProposal(JOIN_AND_ACCEPT);

    expect(result).toEqual({
      ok: true,
      redirectTo: `/projects/${REQUEST_ID}/proposal/${REL_ID}?accept=1&from=contact`,
      notice: 'This proposal can no longer be accepted.',
    });
    expect(log.warn).toHaveBeenCalledWith(
      'Colleague joined but the accept did not go through',
      expect.objectContaining({ requestId: REQUEST_ID, relationshipId: REL_ID })
    );
  });

  it('records then_accepted: false when a fresh join is followed by a failed accept', async () => {
    mocks.runAccept.mockResolvedValue({ success: false, error: 'Nope.' });

    await joinCompanyFromProposal(JOIN_AND_ACCEPT);

    expect(mocks.track).toHaveBeenCalledTimes(1);
    expect(mocks.track).toHaveBeenCalledWith('proposal_colleague_joined', {
      join_mode: 'auto',
      then_accepted: false,
      distinct_id: 'user-sam',
    });
    expect(log.info).toHaveBeenCalledWith(
      'Colleague joined from proposal',
      expect.objectContaining({ thenAccepted: false })
    );
  });

  it('reports join_unavailable when the workspace switch is refused, keeping the membership', async () => {
    mocks.switchWorkspace.mockResolvedValue({ ok: false, reason: 'not_eligible' });

    expect(await joinCompanyFromProposal(JOIN_AND_ACCEPT)).toMatchObject({
      ok: false,
      error: 'join_unavailable',
    });
    expect(mocks.runAccept).not.toHaveBeenCalled();
    expect(log.warn).toHaveBeenCalledWith(
      'Colleague workspace switch refused',
      expect.objectContaining({ reason: 'not_eligible' })
    );
  });

  it('reports join_unavailable when the patched session has no user', async () => {
    mocks.getSession.mockResolvedValue({ user: undefined });

    expect(await joinCompanyFromProposal(JOIN_AND_ACCEPT)).toMatchObject({
      ok: false,
      error: 'join_unavailable',
    });
  });

  it('logs and returns failed when a write throws', async () => {
    mocks.findOrCreateMembership.mockRejectedValue(new Error('db down'));

    expect(await joinCompanyFromProposal(JOIN_AND_ACCEPT)).toMatchObject({
      ok: false,
      error: 'failed',
    });
    expect(log.error).toHaveBeenCalledWith(
      'Colleague join from proposal failed',
      expect.objectContaining({ error: 'db down' })
    );
  });
});

describe('requestToJoinFromProposal', () => {
  const REQUEST_INPUT = { token: TOKEN, action: 'accept' } as const;

  beforeEach(() => {
    mocks.standing.mockResolvedValue(colleague('request'));
  });

  it('rejects malformed input', async () => {
    expect(await requestToJoinFromProposal({ ...REQUEST_INPUT, token: 'x' })).toMatchObject({
      ok: false,
      error: 'validation',
    });
  });

  it('files a pending request and announces it once', async () => {
    const result = await requestToJoinFromProposal(REQUEST_INPUT);

    expect(mocks.findOrCreatePending).toHaveBeenCalledWith({
      partyType: 'company',
      partyId: COMPANY_ID,
      userId: 'user-sam',
    });
    expect(mocks.publish).toHaveBeenCalledWith('party.join_request_created', {
      correlationId: 'jr-1',
      partyType: 'company',
      partyId: COMPANY_ID,
      userId: 'user-sam',
    });
    expect(mocks.track).toHaveBeenCalledWith('proposal_colleague_joined', {
      join_mode: 'request',
      then_accepted: false,
      distinct_id: 'user-sam',
    });
    expect(result).toEqual({ ok: true, status: 'pending' });
  });

  it('is idempotent: an already pending request announces nothing', async () => {
    mocks.findOrCreatePending.mockResolvedValue({
      outcome: 'already_pending',
      request: { id: 'jr-1' },
    });

    expect(await requestToJoinFromProposal(REQUEST_INPUT)).toEqual({ ok: true, status: 'pending' });
    expect(mocks.publish).not.toHaveBeenCalled();
    expect(mocks.track).not.toHaveBeenCalled();
  });

  it.each([
    ['a colleague in auto mode', colleague('auto')],
    ['a member', { kind: 'member' }],
    ['a read-only colleague', { kind: 'read_only' }],
  ])('refuses %s with no write', async (_name, standing) => {
    mocks.standing.mockResolvedValue(standing);

    expect(await requestToJoinFromProposal(REQUEST_INPUT)).toMatchObject({
      ok: false,
      error: 'not_allowed',
    });
    expect(mocks.findOrCreatePending).not.toHaveBeenCalled();
  });

  it('logs and returns failed when the write throws', async () => {
    mocks.findOrCreatePending.mockRejectedValue(new Error('db down'));

    expect(await requestToJoinFromProposal(REQUEST_INPUT)).toMatchObject({
      ok: false,
      error: 'failed',
    });
    expect(log.error).toHaveBeenCalledWith(
      'Colleague join request from proposal failed',
      expect.objectContaining({ error: 'db down' })
    );
  });
});
