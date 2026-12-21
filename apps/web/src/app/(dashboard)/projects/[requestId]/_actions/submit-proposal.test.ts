import { describe, it, expect, vi, beforeEach } from 'vitest';

const REQUEST_ID = 'a0000000-0000-4000-8000-000000000001';
const REL_ID = 'b0000000-0000-4000-8000-000000000002';
const PROPOSAL_ID = 'c0000000-0000-4000-8000-000000000003';
const EXPERT_PROFILE_ID = 'd0000000-0000-4000-8000-000000000004';
const CLIENT_USER_ID = 'e0000000-0000-4000-8000-000000000005';
const COMPANY_ID = 'f0000000-0000-4000-8000-000000000006';
const BALO_OWNER_ID = 'a2000000-0000-4000-8000-000000000008';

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

const mockSanitizeOverview = vi.fn();
const mockSanitizeProject = vi.fn();
vi.mock('@/lib/sanitize/project-html', () => ({
  sanitizeProposalOverviewHtml: (...a: unknown[]) => mockSanitizeOverview(...a),
  sanitizeProjectHtml: (...a: unknown[]) => mockSanitizeProject(...a),
}));

const {
  mockFindById,
  mockListMilestones,
  mockListInstallments,
  mockListClauses,
  mockUpdateDraft,
  mockSetMilestones,
  mockSetInstallments,
  mockPromote,
  mockFindRequestById,
  mockHasSucceededDraft,
  mockInstallmentsSumTo100,
  mockResolveClientRecipient,
  InvalidProposalTransitionError,
  InvalidRelationshipTransitionError,
  ProposalNotDraftError,
  ProposalCoherenceError,
} = vi.hoisted(() => {
  class InvalidProposalTransitionError extends Error {}
  class InvalidRelationshipTransitionError extends Error {}
  class ProposalNotDraftError extends Error {
    constructor(public readonly status: string | null) {
      super('not a draft');
      this.name = 'ProposalNotDraftError';
    }
  }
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
    mockListMilestones: vi.fn(),
    mockListInstallments: vi.fn(),
    mockListClauses: vi.fn(),
    mockUpdateDraft: vi.fn(),
    mockSetMilestones: vi.fn(),
    mockSetInstallments: vi.fn(),
    mockPromote: vi.fn(),
    mockFindRequestById: vi.fn(),
    mockHasSucceededDraft: vi.fn(),
    mockInstallmentsSumTo100: vi.fn(),
    mockResolveClientRecipient: vi.fn(),
    InvalidProposalTransitionError,
    InvalidRelationshipTransitionError,
    ProposalNotDraftError,
    ProposalCoherenceError,
  };
});

vi.mock('@balo/db', () => ({
  proposalsRepository: {
    findById: (...a: unknown[]) => mockFindById(...a),
    updateDraft: (...a: unknown[]) => mockUpdateDraft(...a),
    promoteToSubmit: (...a: unknown[]) => mockPromote(...a),
  },
  proposalMilestonesRepository: {
    listByProposal: (...a: unknown[]) => mockListMilestones(...a),
    setForProposal: (...a: unknown[]) => mockSetMilestones(...a),
  },
  proposalPaymentInstallmentsRepository: {
    listByProposal: (...a: unknown[]) => mockListInstallments(...a),
    setForProposal: (...a: unknown[]) => mockSetInstallments(...a),
  },
  proposalClausesRepository: {
    listByProposal: (...a: unknown[]) => mockListClauses(...a),
  },
  projectRequestsRepository: {
    // BAL-295: the request rollup is derived inside promoteToSubmit; the action
    // re-reads the stored status via findById to source `transitioned`.
    findById: (...a: unknown[]) => mockFindRequestById(...a),
  },
  proposalDraftGenerationsRepository: {
    hasSucceededForRelationship: (...a: unknown[]) => mockHasSucceededDraft(...a),
  },
  installmentsSumTo100: (...a: unknown[]) => mockInstallmentsSumTo100(...a),
  InvalidProposalTransitionError,
  InvalidRelationshipTransitionError,
  ProposalNotDraftError,
  ProposalCoherenceError,
}));

vi.mock('@/lib/project-request/request-client-recipient', () => ({
  resolveRequestClientRecipientId: (...a: unknown[]) => mockResolveClientRecipient(...a),
}));

vi.mock('./_shared/proposal-submitter-label', () => ({
  proposalSubmitterLabel: async () => 'Ada @ CloudPeak',
}));

import { submitProposalAction } from './submit-proposal';
import { log } from '@/lib/logging';

const USER = { id: 'user-expert', firstName: 'Ada', lastName: 'Lovelace' };

const VALID_INPUT = { requestId: REQUEST_ID, relationshipId: REL_ID, proposalId: PROPOSAL_ID };

const DRAFT = {
  id: PROPOSAL_ID,
  status: 'draft',
  relationshipId: REL_ID,
  isCurrent: true,
  overview: '<p>scope</p>',
  pricingMethod: 'fixed',
  priceCents: 500000,
  currency: 'aud',
  baloFeeBps: 2500,
  timeframeWeeks: 6,
  depositCents: null,
  rateCents: null,
  cadence: null,
};

const MILESTONES = [
  {
    title: 'M1',
    descriptionHtml: '<p>d</p>',
    acceptanceCriteria: 'done',
    valueCents: 500000,
    estimatedMinutes: null,
  },
];
const INSTALLMENTS = [{ label: 'Upfront', pct: 100 }];

function accessOk(overrides: Record<string, unknown> = {}) {
  return {
    ok: true,
    ctx: { lens: 'expert' },
    relationship: { expertProfileId: EXPERT_PROFILE_ID, status: 'proposal_requested' },
    request: {
      status: 'proposal_requested',
      title: 'CPQ implementation',
      companyId: COMPANY_ID,
      baloOwnerUserId: BALO_OWNER_ID,
      company: { id: COMPANY_ID, name: 'Northwind' },
    },
    recipient: { role: 'client', userId: CLIENT_USER_ID },
    ...overrides,
  };
}

describe('submitProposalAction', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockRequireUser.mockResolvedValue(USER);
    mockResolveAccess.mockResolvedValue(accessOk());
    mockFindById.mockResolvedValue({ ...DRAFT });
    mockListMilestones.mockResolvedValue(MILESTONES);
    mockListInstallments.mockResolvedValue(INSTALLMENTS);
    mockListClauses.mockResolvedValue([]);
    mockInstallmentsSumTo100.mockReturnValue(true);
    mockSanitizeOverview.mockImplementation((html: string) => html);
    mockSanitizeProject.mockImplementation((html: string) => html);
    mockUpdateDraft.mockResolvedValue({ id: PROPOSAL_ID });
    mockSetMilestones.mockResolvedValue([]);
    mockSetInstallments.mockResolvedValue([]);
    mockPromote.mockResolvedValue({ id: PROPOSAL_ID });
    // Default re-read: the rollup advanced proposal_requested → proposal_submitted
    // (the access pre-op floor is `proposal_requested`), so `transitioned` is true.
    mockFindRequestById.mockResolvedValue({ id: REQUEST_ID, status: 'proposal_submitted' });
    mockPublish.mockResolvedValue(undefined);
    mockResolveClientRecipient.mockResolvedValue(CLIENT_USER_ID);
    mockHasSucceededDraft.mockResolvedValue(false);
  });

  it('rejects when not signed in', async () => {
    mockRequireUser.mockRejectedValue(new Error('Unauthorized'));
    expect(await submitProposalAction(VALID_INPUT)).toEqual({
      success: false,
      error: 'You are not signed in.',
    });
  });

  it('rejects invalid input', async () => {
    expect(await submitProposalAction({ ...VALID_INPUT, proposalId: 'nope' })).toEqual({
      success: false,
      error: 'Invalid request.',
    });
  });

  it('blocks a non-expert (client) lens', async () => {
    mockResolveAccess.mockResolvedValue(accessOk({ ctx: { lens: 'client' } }));
    expect(await submitProposalAction(VALID_INPUT)).toEqual({
      success: false,
      error: 'Only the expert can submit a proposal.',
    });
    expect(mockPromote).not.toHaveBeenCalled();
  });

  it('rejects a draft that is not live / not a draft / wrong relationship', async () => {
    mockFindById.mockResolvedValue({ ...DRAFT, status: 'submitted' });
    expect(await submitProposalAction(VALID_INPUT)).toEqual({
      success: false,
      error: 'This proposal can no longer be submitted.',
    });
  });

  describe('readiness gates (server-side re-validation)', () => {
    it('rejects an empty overview', async () => {
      mockFindById.mockResolvedValue({ ...DRAFT, overview: '<p></p>' });
      const result = await submitProposalAction(VALID_INPUT);
      expect(result).toEqual({ success: false, error: 'Add an overview before submitting.' });
      expect(mockPromote).not.toHaveBeenCalled();
    });

    it('rejects when there are no milestones', async () => {
      mockListMilestones.mockResolvedValue([]);
      const result = await submitProposalAction(VALID_INPUT);
      expect(result.success).toBe(false);
      expect(mockPromote).not.toHaveBeenCalled();
    });

    it('rejects an untitled milestone', async () => {
      mockListMilestones.mockResolvedValue([{ ...MILESTONES[0], title: '   ' }]);
      const result = await submitProposalAction(VALID_INPUT);
      expect(result).toEqual({ success: false, error: 'Every milestone needs a title.' });
    });

    it('rejects Fixed when installments do not sum to 100', async () => {
      mockInstallmentsSumTo100.mockReturnValue(false);
      const result = await submitProposalAction(VALID_INPUT);
      expect(result).toEqual({
        success: false,
        error: 'Payment installments must total 100%.',
      });
      expect(mockPromote).not.toHaveBeenCalled();
    });

    it('rejects Fixed at a zero price', async () => {
      mockFindById.mockResolvedValue({ ...DRAFT, priceCents: 0 });
      const result = await submitProposalAction(VALID_INPUT);
      expect(result).toEqual({
        success: false,
        error: 'Set your project price before submitting.',
      });
      expect(mockPromote).not.toHaveBeenCalled();
    });

    it('rejects Fixed when one milestone is valued and another is not', async () => {
      mockListMilestones.mockResolvedValue([
        { ...MILESTONES[0], valueCents: 500000 },
        { ...MILESTONES[0], title: 'M2', valueCents: null },
      ]);
      const result = await submitProposalAction(VALID_INPUT);
      expect(result).toEqual({
        success: false,
        error: 'Milestone amounts must add up to your project price.',
      });
      expect(mockPromote).not.toHaveBeenCalled();
    });

    it('rejects Fixed when the milestone amounts sum to less than the price', async () => {
      mockListMilestones.mockResolvedValue([
        { ...MILESTONES[0], valueCents: 200000 },
        { ...MILESTONES[0], title: 'M2', valueCents: 200000 },
      ]);
      const result = await submitProposalAction(VALID_INPUT);
      expect(result).toEqual({
        success: false,
        error: 'Milestone amounts must add up to your project price.',
      });
      expect(mockPromote).not.toHaveBeenCalled();
    });

    it('rejects Fixed when a valued milestone is zero', async () => {
      mockListMilestones.mockResolvedValue([
        { ...MILESTONES[0], valueCents: 500000 },
        { ...MILESTONES[0], title: 'M2', valueCents: 0 },
      ]);
      const result = await submitProposalAction(VALID_INPUT);
      expect(result).toEqual({
        success: false,
        error: 'Milestone amounts must add up to your project price.',
      });
      expect(mockPromote).not.toHaveBeenCalled();
    });

    it('accepts Fixed when no milestone carries an amount', async () => {
      mockListMilestones.mockResolvedValue([
        { ...MILESTONES[0], valueCents: null },
        { ...MILESTONES[0], title: 'M2', valueCents: null },
      ]);
      const result = await submitProposalAction(VALID_INPUT);
      expect(result.success).toBe(true);
      expect(mockPromote).toHaveBeenCalled();
    });

    it('accepts Fixed when the milestone amounts add up to the price', async () => {
      mockListMilestones.mockResolvedValue([
        { ...MILESTONES[0], valueCents: 200000 },
        { ...MILESTONES[0], title: 'M2', valueCents: 300000 },
      ]);
      const result = await submitProposalAction(VALID_INPUT);
      expect(result.success).toBe(true);
      expect(mockPromote).toHaveBeenCalled();
    });

    it('accepts T&M with deposit + rate, effort on every milestone, and no installments', async () => {
      mockFindById.mockResolvedValue({
        ...DRAFT,
        pricingMethod: 'tm',
        depositCents: 100000,
        rateCents: 20000,
      });
      mockListMilestones.mockResolvedValue([{ ...MILESTONES[0], estimatedMinutes: 120 }]);
      mockListInstallments.mockResolvedValue([]);
      const result = await submitProposalAction(VALID_INPUT);
      expect(result.success).toBe(true);
      expect(mockPromote).toHaveBeenCalledWith({
        proposalId: PROPOSAL_ID,
        relationshipId: REL_ID,
        // BAL-540 / ADR-1030 — the submitting expert attributes the relationship audit row.
        actorUserId: USER.id,
      });
    });

    it('rejects T&M when a milestone is missing an effort estimate (BAL-294)', async () => {
      mockFindById.mockResolvedValue({
        ...DRAFT,
        pricingMethod: 'tm',
        depositCents: 100000,
        rateCents: 20000,
      });
      mockListMilestones.mockResolvedValue([{ ...MILESTONES[0], estimatedMinutes: null }]);
      mockListInstallments.mockResolvedValue([]);
      const result = await submitProposalAction(VALID_INPUT);
      expect(result).toEqual({
        success: false,
        error: 'Every milestone needs an effort estimate.',
      });
      expect(mockPromote).not.toHaveBeenCalled();
    });

    it('rejects T&M missing deposit/rate', async () => {
      mockFindById.mockResolvedValue({ ...DRAFT, pricingMethod: 'tm' });
      mockListInstallments.mockResolvedValue([]);
      const result = await submitProposalAction(VALID_INPUT);
      expect(result).toEqual({
        success: false,
        error: 'Add a deposit and an hourly rate before submitting.',
      });
    });
  });

  it('sanitises overview + each milestone description before persisting, then promotes', async () => {
    mockSanitizeOverview.mockReturnValue('<p>clean</p>');
    mockSanitizeProject.mockReturnValue('<p>cleanm</p>');
    const result = await submitProposalAction(VALID_INPUT);

    expect(result).toEqual({
      success: true,
      proposalId: PROPOSAL_ID,
      expertProfileId: EXPERT_PROFILE_ID,
      transitioned: true,
      // BAL-357: the fee + client price are NOT returned to the browser — they are
      // emitted server-side via trackServerAndFlush (asserted separately below).
      analytics: {
        priceCents: 500000,
        currency: 'aud',
        totalEstimatedMinutes: 0, // Fixed → effort nulled
        pricingMethod: 'fixed',
        milestoneCount: 1,
      },
    });

    // sanitise the overview with the WIDENED sanitiser
    expect(mockSanitizeOverview).toHaveBeenCalledWith('<p>scope</p>');
    // sanitise each milestone description with the brief sanitiser
    expect(mockSanitizeProject).toHaveBeenCalledWith('<p>d</p>');
    // persisted the cleaned overview
    expect(mockUpdateDraft).toHaveBeenCalledWith(
      expect.objectContaining({ proposalId: PROPOSAL_ID, overview: '<p>clean</p>' })
    );
    expect(mockSetMilestones).toHaveBeenCalledWith({
      proposalId: PROPOSAL_ID,
      milestones: [
        {
          title: 'M1',
          descriptionHtml: '<p>cleanm</p>',
          acceptanceCriteria: 'done',
          valueCents: 500000,
          estimatedMinutes: null,
        },
      ],
    });
  });

  it('persists (updateDraft + both setForProposal) BEFORE promoteToSubmit', async () => {
    const order: string[] = [];
    mockUpdateDraft.mockImplementation(async () => {
      order.push('updateDraft');
      return { id: PROPOSAL_ID };
    });
    mockSetMilestones.mockImplementation(async () => {
      order.push('setMilestones');
      return [];
    });
    mockSetInstallments.mockImplementation(async () => {
      order.push('setInstallments');
      return [];
    });
    mockPromote.mockImplementation(async () => {
      order.push('promote');
      return { id: PROPOSAL_ID };
    });

    await submitProposalAction(VALID_INPUT);

    expect(order.indexOf('promote')).toBeGreaterThan(order.indexOf('updateDraft'));
    expect(order.indexOf('promote')).toBeGreaterThan(order.indexOf('setMilestones'));
    expect(order.indexOf('promote')).toBeGreaterThan(order.indexOf('setInstallments'));
  });

  it('maps a TOCTOU updateDraft (ProposalNotDraftError) to stale copy', async () => {
    // A concurrent submit flips the row out of `draft` between findById and the
    // sanitise→persist updateDraft → the repo throws ProposalNotDraftError.
    mockUpdateDraft.mockRejectedValue(new ProposalNotDraftError('submitted'));
    expect(await submitProposalAction(VALID_INPUT)).toEqual({
      success: false,
      error: 'This proposal can no longer be submitted.',
    });
    // Never reached promotion.
    expect(mockPromote).not.toHaveBeenCalled();
  });

  it.each([
    ['milestones', mockSetMilestones],
    ['installments', mockSetInstallments],
  ])(
    'maps a TOCTOU %s setForProposal (ProposalNotDraftError) to stale copy + a warn',
    async (_label, setter) => {
      setter.mockRejectedValue(new ProposalNotDraftError('submitted'));

      expect(await submitProposalAction(VALID_INPUT)).toEqual({
        success: false,
        error: 'This proposal can no longer be submitted.',
      });
      expect(mockPromote).not.toHaveBeenCalled();
      expect(log.warn).toHaveBeenCalledWith(
        'Proposal submit persist rejected (no longer a draft)',
        {
          proposalId: PROPOSAL_ID,
          relationshipId: REL_ID,
          status: 'submitted',
        }
      );
      expect(log.error).not.toHaveBeenCalled();
    }
  );

  it('maps a stale promote (proposal transition) to stale copy', async () => {
    mockPromote.mockRejectedValue(new InvalidProposalTransitionError());
    expect(await submitProposalAction(VALID_INPUT)).toEqual({
      success: false,
      error: 'This proposal can no longer be submitted.',
    });
  });

  it('maps a stale promote (relationship transition) to stale copy', async () => {
    mockPromote.mockRejectedValue(new InvalidRelationshipTransitionError());
    expect(await submitProposalAction(VALID_INPUT)).toEqual({
      success: false,
      error: 'This proposal can no longer be submitted.',
    });
  });

  // fix round R1 — `proposalsRepository.promoteToSubmit` is one of the twelve writers
  // serialised on the per-request advisory lock (`_shared/request-lock.ts`).
  it('maps a Postgres lock timeout (55P03) to retryable copy and a WARN, not an error', async () => {
    mockPromote.mockRejectedValue(
      Object.assign(new Error('canceling statement due to lock timeout'), { code: '55P03' })
    );
    const result = await submitProposalAction(VALID_INPUT);
    expect(result).toEqual({
      success: false,
      error: 'Something ran at the same moment — please try again.',
    });
    expect(log.warn).toHaveBeenCalledWith(
      'Proposal submit aborted by lock contention — retryable',
      expect.objectContaining({
        requestId: REQUEST_ID,
        relationshipId: REL_ID,
        proposalId: PROPOSAL_ID,
      })
    );
    expect(log.error).not.toHaveBeenCalled();
  });

  it('maps a repo coherence rejection to generic copy + an analytics coherence payload', async () => {
    // The @balo/db guard (defence-in-depth) throws on incoherent committed terms.
    mockPromote.mockRejectedValue(new ProposalCoherenceError('installments_not_100'));
    const result = await submitProposalAction(VALID_INPUT);

    expect(result).toEqual({
      success: false,
      error:
        "This proposal's pricing is incomplete or inconsistent. Refresh and re-check the pricing details before submitting.",
      coherence: {
        rule: 'installments_not_100',
        pricingMethod: 'fixed',
        proposalId: PROPOSAL_ID,
        relationshipId: REL_ID,
      },
    });
    // The raw rule must NEVER leak into the user-facing `error` string.
    expect(result.success).toBe(false);
    if (!result.success) expect(result.error).not.toContain('installments_not_100');
    expect(log.warn).toHaveBeenCalledWith('Proposal coherence rejected', {
      rule: 'installments_not_100',
      pricingMethod: 'fixed',
      proposalId: PROPOSAL_ID,
      relationshipId: REL_ID,
    });
  });

  it('re-reads the rollup-derived request status to source transitioned (BAL-295)', async () => {
    const result = await submitProposalAction(VALID_INPUT);
    expect(result.success).toBe(true);
    if (result.success) expect(result.transitioned).toBe(true);
    // The action no longer issues a request transition — promoteToSubmit derives it.
    expect(mockFindRequestById).toHaveBeenCalledWith(REQUEST_ID);
  });

  it('reports transitioned:false when the stored request status did not advance', async () => {
    // The request was already past proposal_requested (pre-op floor proposal_submitted)
    // → the re-read shows no advance.
    mockResolveAccess.mockResolvedValue(
      accessOk({
        request: {
          status: 'proposal_submitted',
          title: 'CPQ implementation',
          companyId: COMPANY_ID,
          baloOwnerUserId: null,
          company: { id: COMPANY_ID, name: 'Northwind' },
        },
      })
    );
    mockFindRequestById.mockResolvedValue({ id: REQUEST_ID, status: 'proposal_submitted' });
    const result = await submitProposalAction(VALID_INPUT);
    expect(result.success).toBe(true);
    if (result.success) expect(result.transitioned).toBe(false);
  });

  it('publishes the client notification with recipientId + expertName + title', async () => {
    await submitProposalAction(VALID_INPUT);
    expect(mockPublish).toHaveBeenCalledWith('project.proposal_submitted', {
      correlationId: PROPOSAL_ID,
      projectRequestId: REQUEST_ID,
      relationshipId: REL_ID,
      recipientId: CLIENT_USER_ID,
      expertName: 'Ada Lovelace',
      title: 'CPQ implementation',
      companyId: COMPANY_ID,
      baloOwnerUserId: BALO_OWNER_ID,
      clientCompanyName: 'Northwind',
      submitterLabel: 'Ada @ CloudPeak',
    });
  });

  it('passes the request and the creator to the client recipient rule', async () => {
    await submitProposalAction(VALID_INPUT);
    expect(mockResolveClientRecipient).toHaveBeenCalledWith({
      id: REQUEST_ID,
      companyId: COMPANY_ID,
      createdByUserId: CLIENT_USER_ID,
    });
  });

  it('notifies the resolved recipient (the company owner) when the creator was removed (BAL-690)', async () => {
    mockResolveClientRecipient.mockResolvedValue('owner-user');
    const result = await submitProposalAction(VALID_INPUT);
    expect(result.success).toBe(true);
    expect(mockPublish).toHaveBeenCalledWith(
      'project.proposal_submitted',
      expect.objectContaining({ recipientId: 'owner-user' })
    );
  });

  it('still publishes, without recipientId, when no client recipient resolves (BAL-720)', async () => {
    mockResolveClientRecipient.mockResolvedValue(undefined);
    const result = await submitProposalAction(VALID_INPUT);
    expect(result.success).toBe(true);
    expect(mockPublish).toHaveBeenCalledTimes(1);
    const [event, payload] = mockPublish.mock.calls[0] ?? [];
    expect(event).toBe('project.proposal_submitted');
    expect(payload).not.toHaveProperty('recipientId');
    expect(payload).toMatchObject({ companyId: COMPANY_ID, baloOwnerUserId: BALO_OWNER_ID });
  });

  it('publishes a null Balo owner and the neutral company name fallback (BAL-720)', async () => {
    mockResolveAccess.mockResolvedValue(
      accessOk({
        request: {
          status: 'proposal_requested',
          title: 'CPQ implementation',
          companyId: COMPANY_ID,
          baloOwnerUserId: null,
          company: { id: COMPANY_ID, name: '' },
        },
      })
    );
    await submitProposalAction(VALID_INPUT);
    expect(mockPublish).toHaveBeenCalledWith(
      'project.proposal_submitted',
      expect.objectContaining({ baloOwnerUserId: null, clientCompanyName: 'the client' })
    );
  });

  it('rejects when the overview is emptied by the sanitiser', async () => {
    mockSanitizeOverview.mockReturnValue('');
    const result = await submitProposalAction(VALID_INPUT);
    expect(result).toEqual({ success: false, error: 'Add an overview before submitting.' });
    expect(mockPromote).not.toHaveBeenCalled();
  });

  it('logs the business event after promotion', async () => {
    await submitProposalAction(VALID_INPUT);
    expect(log.info).toHaveBeenCalledWith('Proposal submitted', expect.any(Object));
  });

  it('emits PROJECT_PROPOSAL_SUBMITTED SERVER-SIDE with the fee + client price + distinct_id (BAL-357)', async () => {
    const result = await submitProposalAction(VALID_INPUT);
    expect(result.success).toBe(true);
    // The sensitive fee + client price transit the SERVER event, never the result.
    expect(mockTrackServer).toHaveBeenCalledWith('project_proposal_submitted', {
      request_id: REQUEST_ID,
      relationship_id: REL_ID,
      expert_id: EXPERT_PROFILE_ID,
      price_cents: 500000,
      currency: 'aud',
      total_estimated_minutes: 0, // Fixed → effort nulled
      pricing_method: 'fixed',
      balo_fee_bps: 2500,
      client_price_cents: 625000, // applyBaloFee(500000, 2500)
      ai_draft_generated: false,
      assumption_count: 0,
      exclusion_count: 0,
      additional_term_count: 0,
      distinct_id: 'user-expert',
    });
  });

  it('submits a proposal with no clauses at all', async () => {
    mockListClauses.mockResolvedValue([]);
    const result = await submitProposalAction(VALID_INPUT);
    expect(result.success).toBe(true);
    expect(mockPromote).toHaveBeenCalled();
  });

  it('puts the three clause counts on the server event', async () => {
    mockListClauses.mockResolvedValue([
      { kind: 'assumption', body: 'Sandbox provided' },
      { kind: 'assumption', body: 'Two review rounds' },
      { kind: 'exclusion', body: 'Data migration' },
      { kind: 'additional_term', body: 'Net 14' },
      { kind: 'additional_term', body: 'Travel billed at cost' },
      { kind: 'additional_term', body: 'Fixed scope' },
    ]);
    await submitProposalAction(VALID_INPUT);
    expect(mockTrackServer).toHaveBeenCalledWith(
      'project_proposal_submitted',
      expect.objectContaining({
        assumption_count: 2,
        exclusion_count: 1,
        additional_term_count: 3,
      })
    );
  });

  it('does not re-persist clauses at submit', async () => {
    mockListClauses.mockResolvedValue([{ kind: 'exclusion', body: 'Data migration' }]);
    await submitProposalAction(VALID_INPUT);
    expect(mockUpdateDraft.mock.calls[0]?.[0]).not.toHaveProperty('exclusions');
    expect(mockUpdateDraft).toHaveBeenCalledTimes(1);
  });

  it('records ai_draft_generated true when the relationship has a succeeded generation', async () => {
    mockHasSucceededDraft.mockResolvedValue(true);
    const result = await submitProposalAction(VALID_INPUT);
    expect(result.success).toBe(true);
    expect(mockHasSucceededDraft).toHaveBeenCalledWith(REL_ID);
    expect(mockTrackServer).toHaveBeenCalledWith(
      'project_proposal_submitted',
      expect.objectContaining({ ai_draft_generated: true })
    );
  });

  it('records ai_draft_generated false, warns, and still succeeds when the lookup throws', async () => {
    mockHasSucceededDraft.mockRejectedValue(new Error('db down'));
    const result = await submitProposalAction(VALID_INPUT);
    expect(result.success).toBe(true);
    expect(mockTrackServer).toHaveBeenCalledWith(
      'project_proposal_submitted',
      expect.objectContaining({ ai_draft_generated: false })
    );
    expect(log.warn).toHaveBeenCalledWith(
      expect.stringContaining('Proposal draft lookup failed'),
      expect.objectContaining({ relationshipId: REL_ID })
    );
  });
});
