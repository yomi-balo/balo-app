import { describe, it, expect, vi, beforeEach } from 'vitest';
import { PROJECT_TERMS_VERSION } from '@/lib/legal/project-terms';

const REQUEST_ID = 'a0000000-0000-4000-8000-000000000001';
const REL_ID = 'b0000000-0000-4000-8000-000000000002';
const PROPOSAL_ID = 'c0000000-0000-4000-8000-000000000003';
const EXPERT_PROFILE_ID = 'd0000000-0000-4000-8000-000000000004';

vi.mock('server-only', () => ({}));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));

const mockRequireUser = vi.fn();
vi.mock('@/lib/auth/session', () => ({
  requireOnboardedUser: () => mockRequireUser(),
}));

const mockResolveAccess = vi.fn();
vi.mock('@/lib/project-request/resolve-conversation-access', () => ({
  resolveConversationAccess: (...args: unknown[]) => mockResolveAccess(...args),
}));

const mockPublish = vi.fn();
vi.mock('@/lib/notifications/publish', () => ({
  publishNotificationEvent: (...args: unknown[]) => mockPublish(...args),
}));

const mockTrackServer = vi.fn();
vi.mock('@/lib/analytics/server', () => ({
  trackServerAndFlush: (...a: unknown[]) => mockTrackServer(...a),
  PROJECT_SERVER_EVENTS: {
    REQUEST_ACCESS_DENIED: 'project_request_access_denied',
    PROJECT_PROPOSAL_SUBMITTED: 'project_proposal_submitted',
    PROJECT_PROPOSAL_ACCEPTED: 'project_proposal_accepted',
  },
}));

const { runAfterResponseMock, getScheduled, resetScheduled } = vi.hoisted(() => {
  const scheduled = new Map<string, () => Promise<void>>();
  return {
    runAfterResponseMock: vi.fn((label: string, work: () => Promise<void>) => {
      scheduled.set(label, work);
    }),
    getScheduled: (label: string): (() => Promise<void>) | undefined => scheduled.get(label),
    resetScheduled: (): void => {
      scheduled.clear();
    },
  };
});

const mockPublishColleague = vi.fn();
vi.mock('@/lib/proposal-contact/publish-colleague-accept', () => ({
  publishColleagueAcceptBestEffort: (...a: unknown[]) => mockPublishColleague(...a),
}));

const PDF_FREEZE = 'accepted proposal PDF freeze';
const COLLEAGUE_NOTIFICATION = 'colleague accept notification';

vi.mock('@/lib/after-response', () => ({
  runAfterResponse: runAfterResponseMock,
}));

const mockResolveTaxBasis = vi.fn();
vi.mock('@/lib/tax/company-tax-basis', () => ({
  resolveCompanyTaxBasis: (...a: unknown[]) => mockResolveTaxBasis(...a),
}));

const mockFreezePdf = vi.fn();
vi.mock('@/lib/project-request/proposal/pdf/ensure-client-pdf', () => ({
  freezeAcceptedProposalPdf: (...a: unknown[]) => mockFreezePdf(...a),
}));

const {
  mockFindById,
  mockAccept,
  mockFindRequestById,
  mockListClauses,
  mockEnsureBillingGate,
  InvalidProposalTransitionError,
  InvalidRelationshipTransitionError,
  ProposalCoherenceError,
  ExpertNoLongerAvailableError,
} = vi.hoisted(() => {
  class InvalidProposalTransitionError extends Error {}
  class InvalidRelationshipTransitionError extends Error {}
  class ExpertNoLongerAvailableError extends Error {}
  class ProposalCoherenceError extends Error {
    public readonly rule: string;
    constructor(rule: string, message?: string) {
      super(message ?? rule);
      this.name = 'ProposalCoherenceError';
      this.rule = rule;
    }
  }
  return {
    mockFindById: vi.fn(),
    mockAccept: vi.fn(),
    mockFindRequestById: vi.fn(),
    mockListClauses: vi.fn(),
    mockEnsureBillingGate: vi.fn(),
    InvalidProposalTransitionError,
    InvalidRelationshipTransitionError,
    ProposalCoherenceError,
    ExpertNoLongerAvailableError,
  };
});

const mockReportTaxLock = vi.fn();
vi.mock('@/lib/tax/report-kickoff-tax-lock', () => ({
  reportKickoffTaxLock: (...a: unknown[]) => mockReportTaxLock(...a),
}));

vi.mock('@balo/db', () => ({
  proposalsRepository: {
    findById: (...a: unknown[]) => mockFindById(...a),
    accept: (...a: unknown[]) => mockAccept(...a),
  },
  proposalClausesRepository: {
    listByProposal: (...a: unknown[]) => mockListClauses(...a),
  },
  projectRequestsRepository: {
    // BAL-295: the request rollup is derived inside accept(); the action re-reads
    // the stored status via findById to source `transitioned` (best-effort).
    findById: (...a: unknown[]) => mockFindRequestById(...a),
  },
  // BAL-343: the acceptance-time `client_billing` gate confirm. This factory is a
  // FULL module replacement — omitting this export would make the symbol
  // `undefined` at call time and the best-effort wrapper would silently swallow
  // the resulting TypeError.
  ensureClientBillingGateConfirmed: (...a: unknown[]) => mockEnsureBillingGate(...a),
  InvalidProposalTransitionError,
  InvalidRelationshipTransitionError,
  ProposalCoherenceError,
  ExpertNoLongerAvailableError,
}));

import { acceptProposalAction } from './accept-proposal';
import { revalidatePath } from 'next/cache';
import { log } from '@/lib/logging';

const USER = { id: 'user-client', firstName: 'Grace', lastName: 'Hopper' };
const COMPANY_ID = 'company-1';

const VALID_INPUT = { requestId: REQUEST_ID, relationshipId: REL_ID, proposalId: PROPOSAL_ID };

/**
 * BAL-343 — the acceptance-time gate-confirm WARN, pinned as a FULL literal (never
 * `stringContaining`) so a reworded message fails here rather than drifting silently.
 */
const GATE_WARN_MESSAGE = 'Client billing gate auto-confirm failed after accept commit';

const PROPOSAL = {
  id: PROPOSAL_ID,
  status: 'submitted',
  relationshipId: REL_ID,
  isCurrent: true,
  pricingMethod: 'fixed',
  priceCents: 500000,
  currency: 'aud',
  baloFeeBps: 2500,
};

function accessOk(overrides: Record<string, unknown> = {}) {
  return {
    ok: true,
    ctx: { lens: 'client' },
    relationship: { expertProfileId: EXPERT_PROFILE_ID, status: 'proposal_submitted' },
    request: {
      status: 'proposal_submitted',
      title: 'CPQ implementation',
      companyId: COMPANY_ID,
      company: { name: 'Acme Corp' },
    },
    recipient: { role: 'expert', expertProfileId: EXPERT_PROFILE_ID },
    ...overrides,
  };
}

describe('acceptProposalAction', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockRequireUser.mockResolvedValue(USER);
    mockResolveAccess.mockResolvedValue(accessOk());
    mockFindById.mockResolvedValue({ ...PROPOSAL });
    mockAccept.mockResolvedValue({ id: PROPOSAL_ID });
    mockListClauses.mockResolvedValue([]);
    mockResolveTaxBasis.mockResolvedValue({ state: 'no_rule' });
    // Default re-read: the rollup advanced proposal_submitted → accepted (the access
    // pre-op floor is `proposal_submitted`), so `transitioned` is true.
    mockFindRequestById.mockResolvedValue({ id: REQUEST_ID, status: 'accepted' });
    mockPublish.mockResolvedValue(undefined);
    // `clearAllMocks` clears calls but KEEPS implementations — re-set the default
    // resolution every test, same as mockAccept / mockFindById above.
    mockEnsureBillingGate.mockResolvedValue(undefined);
    resetScheduled();
    mockPublishColleague.mockResolvedValue(undefined);
    mockFreezePdf.mockResolvedValue({
      key: 'proposals/p/accepted.pdf',
      bytes: new Uint8Array([1]),
    });
  });

  it('rejects when not signed in', async () => {
    mockRequireUser.mockRejectedValue(new Error('Unauthorized'));
    expect(await acceptProposalAction(VALID_INPUT)).toEqual({
      success: false,
      error: 'You are not signed in.',
    });
    expect(mockAccept).not.toHaveBeenCalled();
  });

  it('rejects invalid input', async () => {
    expect(await acceptProposalAction({ ...VALID_INPUT, proposalId: 'nope' })).toEqual({
      success: false,
      error: 'Invalid request.',
    });
    expect(mockAccept).not.toHaveBeenCalled();
  });

  it('bubbles the access guard error', async () => {
    mockResolveAccess.mockResolvedValue({
      ok: false,
      error: 'You do not have access to this conversation.',
    });
    expect(await acceptProposalAction(VALID_INPUT)).toEqual({
      success: false,
      error: 'You do not have access to this conversation.',
    });
    expect(mockAccept).not.toHaveBeenCalled();
  });

  it('blocks a non-client (expert) lens', async () => {
    mockResolveAccess.mockResolvedValue(accessOk({ ctx: { lens: 'expert' } }));
    expect(await acceptProposalAction(VALID_INPUT)).toEqual({
      success: false,
      error: 'Only the client can accept a proposal.',
    });
    expect(mockAccept).not.toHaveBeenCalled();
  });

  it('blocks an admin lens', async () => {
    mockResolveAccess.mockResolvedValue(accessOk({ ctx: { lens: 'admin' } }));
    expect(await acceptProposalAction(VALID_INPUT)).toEqual({
      success: false,
      error: 'Only the client can accept a proposal.',
    });
    expect(mockAccept).not.toHaveBeenCalled();
  });

  it('rejects when the proposal is not found', async () => {
    mockFindById.mockResolvedValue(undefined);
    expect(await acceptProposalAction(VALID_INPUT)).toEqual({
      success: false,
      error: 'This proposal can no longer be accepted.',
    });
    expect(mockAccept).not.toHaveBeenCalled();
  });

  it('rejects a proposal that is not submitted', async () => {
    mockFindById.mockResolvedValue({ ...PROPOSAL, status: 'draft' });
    expect(await acceptProposalAction(VALID_INPUT)).toEqual({
      success: false,
      error: 'This proposal can no longer be accepted.',
    });
    expect(mockAccept).not.toHaveBeenCalled();
  });

  it('rejects a proposal belonging to a different relationship', async () => {
    mockFindById.mockResolvedValue({ ...PROPOSAL, relationshipId: 'other-rel' });
    expect(await acceptProposalAction(VALID_INPUT)).toEqual({
      success: false,
      error: 'This proposal can no longer be accepted.',
    });
    expect(mockAccept).not.toHaveBeenCalled();
  });

  it('rejects a non-current proposal', async () => {
    mockFindById.mockResolvedValue({ ...PROPOSAL, isCurrent: false });
    expect(await acceptProposalAction(VALID_INPUT)).toEqual({
      success: false,
      error: 'This proposal can no longer be accepted.',
    });
    expect(mockAccept).not.toHaveBeenCalled();
  });

  it('counts only the additional terms on the accept event, reading them before the commit', async () => {
    mockListClauses.mockResolvedValue([
      { kind: 'assumption', body: 'Sandbox provided' },
      { kind: 'exclusion', body: 'Data migration' },
      { kind: 'additional_term', body: 'Net 14' },
      { kind: 'additional_term', body: 'Travel at cost' },
    ]);

    await acceptProposalAction(VALID_INPUT);

    expect(mockListClauses).toHaveBeenCalledWith(PROPOSAL_ID);
    expect(mockTrackServer).toHaveBeenCalledWith(
      'project_proposal_accepted',
      expect.objectContaining({ additional_term_count: 2 })
    );
    expect(mockListClauses.mock.invocationCallOrder[0]).toBeLessThan(
      mockAccept.mock.invocationCallOrder[0] ?? 0
    );
  });

  it.each([
    [{ state: 'applies', countryCode: 'AU', label: 'GST', rateBps: 1000 }, 'applies'],
    [{ state: 'none', countryCode: 'NZ', label: 'GST', note: null }, 'none'],
    [{ state: 'unknown' }, 'unknown'],
  ])(
    'records the live tax state of the request company on the accept event (%#)',
    async (basis, state) => {
      mockResolveTaxBasis.mockResolvedValue(basis);

      await acceptProposalAction(VALID_INPUT);

      expect(mockResolveTaxBasis).toHaveBeenCalledWith(COMPANY_ID);
      expect(mockTrackServer).toHaveBeenCalledWith(
        'project_proposal_accepted',
        expect.objectContaining({ tax_state: state })
      );
    }
  );

  it('does not commit the accept when the clause read fails', async () => {
    mockListClauses.mockRejectedValue(new Error('db down'));

    const result = await acceptProposalAction(VALID_INPUT);

    expect(result).toEqual({
      success: false,
      error: 'Could not accept this proposal. Please try again.',
    });
    expect(mockAccept).not.toHaveBeenCalled();
  });

  it('accepts the proposal, advances the aggregate, publishes, and returns success', async () => {
    const result = await acceptProposalAction(VALID_INPUT);

    expect(result).toEqual({
      success: true,
      proposalId: PROPOSAL_ID,
      expertProfileId: EXPERT_PROFILE_ID,
      transitioned: true,
    });

    // BAL-357: the fee + client price are emitted server-side, NOT returned to the
    // client's browser.
    expect(mockTrackServer).toHaveBeenCalledWith('project_proposal_accepted', {
      request_id: REQUEST_ID,
      relationship_id: REL_ID,
      expert_id: EXPERT_PROFILE_ID,
      proposal_id: PROPOSAL_ID,
      balo_fee_bps: 2500,
      client_price_cents: 625000, // applyBaloFee(500000, 2500)
      additional_term_count: 0,
      terms_version: PROJECT_TERMS_VERSION,
      tax_state: 'no_rule',
      distinct_id: 'user-client',
    });

    // Commits the accept via the EXISTING repo method.
    // BAL-540 / ADR-1030 — the accepting client attributes the relationship's audit row.
    expect(mockAccept).toHaveBeenCalledWith({
      id: PROPOSAL_ID,
      actorUserId: USER.id,
      termsVersion: PROJECT_TERMS_VERSION,
    });

    // BAL-295: the action no longer issues a request transition — accept() derives
    // the request rollup. It re-reads the stored status to source `transitioned`.
    expect(mockFindRequestById).toHaveBeenCalledWith(REQUEST_ID);

    // Publishes the acceptance notification with the winning expertProfileId.
    expect(mockPublish).toHaveBeenCalledWith('project.proposal_accepted', {
      correlationId: PROPOSAL_ID,
      projectRequestId: REQUEST_ID,
      relationshipId: REL_ID,
      expertProfileId: EXPERT_PROFILE_ID,
      clientName: 'Grace Hopper',
      clientCompanyName: 'Acme Corp',
      title: 'CPQ implementation',
      priceCents: 500000,
      currency: 'aud',
    });

    expect(log.info).toHaveBeenCalledWith(
      'Proposal accepted',
      expect.objectContaining({ termsVersion: PROJECT_TERMS_VERSION })
    );

    // Revalidates BOTH the request-detail page and the proposal surface the
    // client accepted from (defensive — avoids a stale "still acceptable" state
    // on back-navigation).
    expect(revalidatePath).toHaveBeenCalledWith(`/projects/${REQUEST_ID}`);
    expect(revalidatePath).toHaveBeenCalledWith(`/projects/${REQUEST_ID}/proposal/${REL_ID}`);
  });

  it('falls back to "their company" when the request has no company', async () => {
    mockResolveAccess.mockResolvedValue(
      accessOk({
        request: { status: 'proposal_submitted', title: 'CPQ implementation', company: null },
      })
    );
    await acceptProposalAction(VALID_INPUT);
    expect(mockPublish).toHaveBeenCalledWith(
      'project.proposal_accepted',
      expect.objectContaining({ clientCompanyName: 'their company' })
    );
  });

  it('maps a stale accept (proposal transition) to stale copy', async () => {
    mockAccept.mockRejectedValue(new InvalidProposalTransitionError());
    expect(await acceptProposalAction(VALID_INPUT)).toEqual({
      success: false,
      error: 'This proposal can no longer be accepted.',
    });
  });

  it('maps a stale accept (relationship transition) to stale copy', async () => {
    mockAccept.mockRejectedValue(new InvalidRelationshipTransitionError());
    expect(await acceptProposalAction(VALID_INPUT)).toEqual({
      success: false,
      error: 'This proposal can no longer be accepted.',
    });
  });

  it('maps a repo coherence rejection to generic copy + an analytics coherence payload', async () => {
    mockAccept.mockRejectedValue(new ProposalCoherenceError('tm_missing_rate'));
    const result = await acceptProposalAction(VALID_INPUT);

    expect(result).toEqual({
      success: false,
      error:
        "This proposal's pricing is incomplete or inconsistent. Refresh and ask the expert to re-check the pricing before accepting.",
      coherence: {
        rule: 'tm_missing_rate',
        pricingMethod: 'fixed',
        proposalId: PROPOSAL_ID,
        relationshipId: REL_ID,
      },
    });
    if (!result.success) expect(result.error).not.toContain('tm_missing_rate');
    expect(log.warn).toHaveBeenCalledWith('Proposal coherence rejected', {
      rule: 'tm_missing_rate',
      pricingMethod: 'fixed',
      proposalId: PROPOSAL_ID,
      relationshipId: REL_ID,
    });
  });

  it('reports transitioned:false when the stored request status did not advance', async () => {
    // The request was already past proposal_submitted (pre-op floor accepted) → the
    // re-read shows no advance.
    mockResolveAccess.mockResolvedValue(
      accessOk({
        request: {
          status: 'accepted',
          title: 'CPQ implementation',
          company: { name: 'Acme Corp' },
        },
      })
    );
    mockFindRequestById.mockResolvedValue({ id: REQUEST_ID, status: 'accepted' });
    const result = await acceptProposalAction(VALID_INPUT);
    expect(result.success).toBe(true);
    if (result.success) expect(result.transitioned).toBe(false);
  });

  it('maps an unexpected accept failure to the generic error and logs it (outer catch)', async () => {
    // A PLAIN error (not a typed transition error) propagates to the outer catch.
    mockAccept.mockRejectedValue(new Error('db down'));
    expect(await acceptProposalAction(VALID_INPUT)).toEqual({
      success: false,
      error: 'Could not accept this proposal. Please try again.',
    });
    expect(log.error).toHaveBeenCalledWith('Failed to accept proposal', expect.any(Object));
  });

  // fix round R1 — `proposalsRepository.accept` is one of the twelve writers serialised on the
  // per-request advisory lock (`_shared/request-lock.ts`).
  it('maps a Postgres lock timeout (55P03) to retryable copy and a WARN, not an error', async () => {
    mockAccept.mockRejectedValue(
      Object.assign(new Error('canceling statement due to lock timeout'), { code: '55P03' })
    );
    const result = await acceptProposalAction(VALID_INPUT);
    expect(result).toEqual({
      success: false,
      error: 'Something ran at the same moment — please try again.',
    });
    expect(log.warn).toHaveBeenCalledWith(
      'Proposal accept aborted by lock contention — retryable',
      expect.objectContaining({
        requestId: REQUEST_ID,
        relationshipId: REL_ID,
        proposalId: PROPOSAL_ID,
      })
    );
    expect(log.error).not.toHaveBeenCalled();
  });

  it('keeps the accept committed (success, transitioned:false) when the best-effort status re-read throws', async () => {
    // A failure on the analytics-only re-read is logged and swallowed — the
    // already-committed accept must still succeed (BAL-295).
    mockFindRequestById.mockRejectedValue(new Error('conn reset'));
    const result = await acceptProposalAction(VALID_INPUT);
    expect(result.success).toBe(true);
    if (result.success) expect(result.transitioned).toBe(false);
    // The accept committed before the best-effort re-read ran.
    // BAL-540 / ADR-1030 — the accepting client attributes the relationship's audit row.
    expect(mockAccept).toHaveBeenCalledWith({
      id: PROPOSAL_ID,
      actorUserId: USER.id,
      termsVersion: PROJECT_TERMS_VERSION,
    });
    expect(log.error).toHaveBeenCalledWith(
      'Request status re-read failed after accept commit',
      expect.any(Object)
    );
  });

  it('does not fail the action when the notification publish rejects', async () => {
    mockPublish.mockRejectedValue(new Error('engine down'));
    const result = await acceptProposalAction(VALID_INPUT);
    expect(result.success).toBe(true);
    if (result.success) expect(result.transitioned).toBe(true);
    // BAL-540 / ADR-1030 — the accepting client attributes the relationship's audit row.
    expect(mockAccept).toHaveBeenCalledWith({
      id: PROPOSAL_ID,
      actorUserId: USER.id,
      termsVersion: PROJECT_TERMS_VERSION,
    });
  });

  // ── BAL-343: the acceptance-time `client_billing` gate confirm ──────────────

  it('reports the tax lock outcome of the gate confirm for the accepting user (BAL-713)', async () => {
    const taxLock = {
      outcome: 'locked',
      billingEntityCode: 'AU',
      ruleId: 'rule-1',
      rateBps: 1000,
      label: 'GST',
      previewDiffered: false,
      deliveredToAustralia: false,
      deliveredToAustraliaSource: 'none',
    };
    mockEnsureBillingGate.mockResolvedValue(taxLock);

    await acceptProposalAction(VALID_INPUT);

    expect(mockReportTaxLock).toHaveBeenCalledWith(
      REQUEST_ID,
      taxLock,
      expect.any(String),
      'billing_confirmed'
    );
  });

  it('does not report a tax lock when the gate confirm throws (BAL-713)', async () => {
    mockEnsureBillingGate.mockRejectedValue(new Error('gate down'));

    const result = await acceptProposalAction(VALID_INPUT);

    expect(result.success).toBe(true);
    expect(mockReportTaxLock).not.toHaveBeenCalled();
  });

  it('confirms the client_billing kickoff gate AFTER the accept commits (BAL-343)', async () => {
    const result = await acceptProposalAction(VALID_INPUT);
    expect(result.success).toBe(true);
    expect(mockEnsureBillingGate).toHaveBeenCalledWith(REQUEST_ID);
    expect(mockEnsureBillingGate).toHaveBeenCalledTimes(1);

    // ORDERING — the gate confirm must run AFTER the commit, never before it (a
    // pre-commit call reads pre-transaction status on its own connection and
    // silently no-ops).
    expect(mockAccept.mock.invocationCallOrder).toHaveLength(1);
    expect(mockEnsureBillingGate.mock.invocationCallOrder).toHaveLength(1);
    const [acceptOrder] = mockAccept.mock.invocationCallOrder;
    const [gateOrder] = mockEnsureBillingGate.mock.invocationCallOrder;
    if (acceptOrder === undefined) throw new Error('no accept call recorded');
    if (gateOrder === undefined) throw new Error('no gate-confirm call recorded');
    expect(gateOrder).toBeGreaterThan(acceptOrder);
  });

  it('does NOT confirm the gate when the accept is stale (typed transition error)', async () => {
    mockAccept.mockRejectedValue(new InvalidProposalTransitionError());
    expect(await acceptProposalAction(VALID_INPUT)).toEqual({
      success: false,
      error: 'This proposal can no longer be accepted.',
    });
    expect(mockEnsureBillingGate).not.toHaveBeenCalled();
  });

  it('refuses with clear copy when the expert is no longer live, and confirms no gate', async () => {
    mockAccept.mockRejectedValue(new ExpertNoLongerAvailableError());
    expect(await acceptProposalAction(VALID_INPUT)).toEqual({
      success: false,
      error:
        'This expert is no longer available, so this proposal can’t be accepted. Contact Balo support if you need help.',
    });
    expect(mockEnsureBillingGate).not.toHaveBeenCalled();
  });

  it('does NOT confirm the gate when the accept is coherence-rejected', async () => {
    mockAccept.mockRejectedValue(new ProposalCoherenceError('tm_missing_rate'));
    const result = await acceptProposalAction(VALID_INPUT);
    expect(result.success).toBe(false);
    expect(mockEnsureBillingGate).not.toHaveBeenCalled();
  });

  it('does NOT confirm the gate when access is denied, nor for a non-client lens', async () => {
    mockResolveAccess.mockResolvedValue({
      ok: false,
      error: 'You do not have access to this conversation.',
    });
    expect((await acceptProposalAction(VALID_INPUT)).success).toBe(false);
    expect(mockEnsureBillingGate).not.toHaveBeenCalled();

    mockResolveAccess.mockResolvedValue(accessOk({ ctx: { lens: 'expert' } }));
    expect((await acceptProposalAction(VALID_INPUT)).success).toBe(false);
    expect(mockEnsureBillingGate).not.toHaveBeenCalled();
  });

  it('a rejected gate confirm does NOT fail an already-committed accept — success plus a WARN', async () => {
    const gateError = new Error('locked');
    mockEnsureBillingGate.mockRejectedValue(gateError);
    const result = await acceptProposalAction(VALID_INPUT);

    // The accept COMMITTED — the client must never be told it failed.
    expect(result).toEqual({
      success: true,
      proposalId: PROPOSAL_ID,
      expertProfileId: EXPERT_PROFILE_ID,
      transitioned: true,
    });
    expect(log.warn).toHaveBeenCalledWith(GATE_WARN_MESSAGE, {
      requestId: REQUEST_ID,
      error: 'locked',
      // The unexpected class has a generic message, so the stack is the only
      // thing naming the failing query path. Pinned to the thrown error's OWN
      // stack, not `expect.any(String)`.
      stack: gateError.stack,
    });
    // Pins the LEVEL: recoverable, self-healing → WARN, never ERROR.
    expect(log.error).not.toHaveBeenCalled();
    // The swallow must not short-circuit the rest of the post-commit body.
    expect(revalidatePath).toHaveBeenCalledWith(`/projects/${REQUEST_ID}`);
    expect(revalidatePath).toHaveBeenCalledWith(`/projects/${REQUEST_ID}/proposal/${REL_ID}`);
  });

  it('treats a benign InvalidKickoffStateError exactly like any other failure — one arm, same WARN', async () => {
    // The documented benign race: `ensureClientBillingGateConfirmed`'s unlocked
    // step-4 status check vs. `confirmKickoffGate`'s own FOR UPDATE read.
    // Deliberately NOT given its own catch arm — the consequence is identical
    // (gate stays open, accept still succeeds).
    const raceError = Object.assign(
      new Error('Kickoff gate cannot be set while request is kickoff_approved'),
      { name: 'InvalidKickoffStateError' }
    );
    mockEnsureBillingGate.mockRejectedValue(raceError);
    const result = await acceptProposalAction(VALID_INPUT);
    expect(result.success).toBe(true);
    expect(log.warn).toHaveBeenCalledWith(GATE_WARN_MESSAGE, {
      requestId: REQUEST_ID,
      error: 'Kickoff gate cannot be set while request is kickoff_approved',
      stack: raceError.stack,
    });
    expect(log.error).not.toHaveBeenCalled();
  });

  it('AWAITS the gate confirm before returning, so the client cannot re-render before the write lands', async () => {
    let release: (() => void) | undefined;
    mockEnsureBillingGate.mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          release = resolve;
        })
    );

    let settled = false;
    const pending = acceptProposalAction(VALID_INPUT).then((r) => {
      settled = true;
      return r;
    });

    // Wait until the gate confirm has actually been entered…
    await vi.waitFor(() => expect(mockEnsureBillingGate).toHaveBeenCalledTimes(1));
    // …and prove the action has NOT resolved while it is still in flight. A
    // fire-and-forget call would have fallen through to the two revalidatePath
    // calls and the return by now — `vi.waitFor` has already yielded the event
    // loop several times.
    expect(settled).toBe(false);

    expect(release).toBeDefined();
    release?.();
    const result = await pending;
    expect(result.success).toBe(true);
  });

  describe('tells the contact when a colleague accepts (BAL-696)', () => {
    it('schedules the publisher once, after the commit, without running it inline', async () => {
      const result = await acceptProposalAction(VALID_INPUT);

      expect(result.success).toBe(true);
      expect(runAfterResponseMock).toHaveBeenCalledWith(
        COLLEAGUE_NOTIFICATION,
        expect.any(Function)
      );
      expect(mockPublishColleague).not.toHaveBeenCalled();
    });

    it('hands the publisher the acceptor, the request, the relationship and the accepted proposal', async () => {
      const access = accessOk();
      mockResolveAccess.mockResolvedValue(access);
      mockRequireUser.mockResolvedValue({ ...USER, email: 'sam@northwind.io' });
      await acceptProposalAction(VALID_INPUT);

      await getScheduled(COLLEAGUE_NOTIFICATION)?.();

      expect(mockPublishColleague).toHaveBeenCalledWith({
        acceptor: { id: 'user-client', email: 'sam@northwind.io' },
        acceptorName: 'Grace Hopper',
        request: access.request,
        relationship: access.relationship,
        proposal: expect.objectContaining({ id: PROPOSAL_ID }),
      });
    });

    it.each([
      ['a stale accept', () => mockAccept.mockRejectedValue(new InvalidProposalTransitionError())],
      [
        'an unavailable expert',
        () => mockAccept.mockRejectedValue(new ExpertNoLongerAvailableError()),
      ],
      [
        'a coherence rejection',
        () => mockAccept.mockRejectedValue(new ProposalCoherenceError('fixed_price_missing')),
      ],
      ['a proposal that is no longer submitted', () => mockFindById.mockResolvedValue(undefined)],
    ])('schedules nothing on %s', async (_label, arrange) => {
      arrange();
      const result = await acceptProposalAction(VALID_INPUT);

      expect(result.success).toBe(false);
      expect(getScheduled(COLLEAGUE_NOTIFICATION)).toBeUndefined();
    });
  });

  describe('freezes the accepted PDF after the response (BAL-668)', () => {
    const FREEZE_WARN_MESSAGE = 'Accepted proposal PDF freeze after accept failed';

    it('schedules the freeze once without running it inline', async () => {
      const result = await acceptProposalAction(VALID_INPUT);

      expect(result.success).toBe(true);
      expect(runAfterResponseMock).toHaveBeenCalledWith(PDF_FREEZE, expect.any(Function));
      expect(mockFreezePdf).not.toHaveBeenCalled();
    });

    it('freezes with the request, relationship and accepted proposal it already holds', async () => {
      const access = accessOk();
      mockResolveAccess.mockResolvedValue(access);
      await acceptProposalAction(VALID_INPUT);

      await getScheduled(PDF_FREEZE)?.();

      expect(mockFreezePdf).toHaveBeenCalledTimes(1);
      expect(mockFreezePdf).toHaveBeenCalledWith({
        request: access.request,
        relationship: access.relationship,
        proposal: expect.objectContaining({ id: PROPOSAL_ID }),
      });
      expect(log.warn).not.toHaveBeenCalledWith(FREEZE_WARN_MESSAGE, expect.anything());
    });

    it('a rejected freeze never fails the accept — success on the action, one WARN from the deferred work', async () => {
      const freezeError = new Error('r2 down');
      mockFreezePdf.mockRejectedValue(freezeError);

      const result = await acceptProposalAction(VALID_INPUT);
      expect(result.success).toBe(true);

      await expect(getScheduled(PDF_FREEZE)?.()).resolves.toBeUndefined();
      expect(log.warn).toHaveBeenCalledWith(FREEZE_WARN_MESSAGE, {
        requestId: REQUEST_ID,
        relationshipId: REL_ID,
        proposalId: PROPOSAL_ID,
        error: 'r2 down',
        stack: freezeError.stack,
      });
      expect(log.error).not.toHaveBeenCalled();
    });

    it.each([
      ['a stale accept', () => mockAccept.mockRejectedValue(new InvalidProposalTransitionError())],
      [
        'a coherence rejection',
        () => mockAccept.mockRejectedValue(new ProposalCoherenceError('fixed_price_missing')),
      ],
      ['access denied', () => mockResolveAccess.mockResolvedValue({ ok: false, error: 'no' })],
    ])('schedules nothing on %s', async (_label, arrange) => {
      arrange();
      const result = await acceptProposalAction(VALID_INPUT);

      expect(result.success).toBe(false);
      expect(runAfterResponseMock).not.toHaveBeenCalled();
    });
  });
});
