import { describe, it, expect, vi, beforeEach } from 'vitest';

const REQUEST_ID = 'a0000000-0000-4000-8000-000000000001';
const REL_ID = 'b0000000-0000-4000-8000-000000000002';
const V1_ID = 'c0000000-0000-4000-8000-000000000003';
const V2_ID = 'f0000000-0000-4000-8000-000000000006';
const EXPERT_PROFILE_ID = 'd0000000-0000-4000-8000-000000000004';
const CLIENT_USER_ID = 'e0000000-0000-4000-8000-000000000005';
const UPLOADER_ID = 'a1000000-0000-4000-8000-000000000007';
const BALO_OWNER_ID = 'a2000000-0000-4000-8000-000000000008';

vi.mock('server-only', () => ({}));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));

const mockRequireUser = vi.fn();
vi.mock('@/lib/auth/session', () => ({
  requireOnboardedUser: () => mockRequireUser(),
}));

const mockHoldsDelivery = vi.fn();
vi.mock('@/lib/project-request/relationship-delivery', () => ({
  holdsRelationshipDelivery: (...args: unknown[]) => mockHoldsDelivery(...args),
}));

const mockResolveBookingExpertDisplay = vi.fn();
vi.mock('@/lib/booking/load-booking-context', () => ({
  FALLBACK_EXPERT_PARTY_LABEL: 'An expert',
  resolveBookingExpertDisplay: (...args: unknown[]) => mockResolveBookingExpertDisplay(...args),
}));

vi.mock('@/lib/client-setup/company-awaiting-claim', () => ({
  companyAwaitsClaim: () => Promise.resolve(true),
}));

const mockResolveAccess = vi.fn();
vi.mock('@/lib/project-request/resolve-conversation-access', () => ({
  resolveConversationAccess: (...args: unknown[]) => mockResolveAccess(...args),
}));

const mockPublish = vi.fn();
vi.mock('@/lib/notifications/publish', () => ({
  publishNotificationEvent: (...args: unknown[]) => mockPublish(...args),
}));

const mockResolveClientRecipient = vi.fn();
vi.mock('@/lib/project-request/request-client-recipient', () => ({
  resolveRequestClientRecipientId: (...args: unknown[]) => mockResolveClientRecipient(...args),
}));

const mockSanitizeOverview = vi.fn();
const mockSanitizeProject = vi.fn();
vi.mock('@/lib/sanitize/project-html', () => ({
  sanitizeProposalOverviewHtml: (...a: unknown[]) => mockSanitizeOverview(...a),
  sanitizeProjectHtml: (...a: unknown[]) => mockSanitizeProject(...a),
}));

const mockCopyObject = vi.fn();
const mockGenerateKey = vi.fn();
vi.mock('@/lib/storage/proposal-document', () => ({
  copyProposalDocumentObject: (...a: unknown[]) => mockCopyObject(...a),
  generateProposalDocumentKey: (...a: unknown[]) => mockGenerateKey(...a),
}));

const {
  mockFindCurrent,
  mockResubmit,
  mockSetMilestones,
  mockSetInstallments,
  mockListDocuments,
  mockAddDocument,
  mockListClauses,
  mockTransitionRequest,
  mockAdvanceRelationship,
  mockInstallmentsSumTo100,
  InvalidProposalTransitionError,
  InvalidRelationshipTransitionError,
  ProposalCoherenceError,
} = vi.hoisted(() => {
  class InvalidProposalTransitionError extends Error {}
  class InvalidRelationshipTransitionError extends Error {}
  class ProposalCoherenceError extends Error {
    public readonly rule: string;
    constructor(rule: string, message?: string) {
      super(message ?? rule);
      this.name = 'ProposalCoherenceError';
      this.rule = rule;
    }
  }
  return {
    mockFindCurrent: vi.fn(),
    mockResubmit: vi.fn(),
    // The action no longer calls the child `setForProposal` repos (children are now
    // written inside `resubmit`'s transaction). These mocks exist only to assert
    // they are NEVER called.
    mockSetMilestones: vi.fn(),
    mockSetInstallments: vi.fn(),
    mockListDocuments: vi.fn(),
    mockAddDocument: vi.fn(),
    mockListClauses: vi.fn(),
    mockTransitionRequest: vi.fn(),
    mockAdvanceRelationship: vi.fn(),
    mockInstallmentsSumTo100: vi.fn(),
    InvalidProposalTransitionError,
    InvalidRelationshipTransitionError,
    ProposalCoherenceError,
  };
});

vi.mock('@balo/db', () => ({
  proposalsRepository: {
    findCurrentByRelationship: (...a: unknown[]) => mockFindCurrent(...a),
    resubmit: (...a: unknown[]) => mockResubmit(...a),
  },
  proposalMilestonesRepository: {
    setForProposal: (...a: unknown[]) => mockSetMilestones(...a),
  },
  proposalPaymentInstallmentsRepository: {
    setForProposal: (...a: unknown[]) => mockSetInstallments(...a),
  },
  proposalDocumentsRepository: {
    listByProposal: (...a: unknown[]) => mockListDocuments(...a),
    addDocument: (...a: unknown[]) => mockAddDocument(...a),
  },
  proposalClausesRepository: {
    listByProposal: (...a: unknown[]) => mockListClauses(...a),
  },
  projectRequestsRepository: {
    transitionStatus: (...a: unknown[]) => mockTransitionRequest(...a),
  },
  // The shared readiness helper imports installmentsSumTo100 from @balo/db.
  installmentsSumTo100: (...a: unknown[]) => mockInstallmentsSumTo100(...a),
  advanceRelationshipStatus: (...a: unknown[]) => mockAdvanceRelationship(...a),
  InvalidProposalTransitionError,
  InvalidRelationshipTransitionError,
  ProposalCoherenceError,
}));

import { resubmitProposalAction } from './resubmit-proposal';
import { log } from '@/lib/logging';

const USER = {
  id: 'user-expert',
  firstName: 'Ada',
  lastName: 'Lovelace',
  expertProfileId: EXPERT_PROFILE_ID,
};

const VALID_INPUT = {
  requestId: REQUEST_ID,
  relationshipId: REL_ID,
  fromProposalId: V1_ID,
  overview: '<p>scope</p>',
  pricingMethod: 'fixed' as const,
  priceCents: 500000,
  currency: 'aud',
  timeframeWeeks: 6,
  milestones: [
    { title: 'M1', descriptionHtml: '<p>d</p>', acceptanceCriteria: 'done', valueCents: 500000 },
  ],
  installments: [{ label: 'Upfront', pct: 100 }],
};

const CURRENT_V1 = {
  id: V1_ID,
  status: 'changes_requested',
  relationshipId: REL_ID,
  isCurrent: true,
};

const V2_ROW = {
  id: V2_ID,
  version: 2,
  priceCents: 500000,
  currency: 'aud',
};

function accessOk(overrides: Record<string, unknown> = {}) {
  return {
    ok: true,
    ctx: { lens: 'expert' },
    relationship: { id: REL_ID, expertProfileId: EXPERT_PROFILE_ID, status: 'proposal_submitted' },
    request: {
      status: 'proposal_submitted',
      title: 'CPQ implementation',
      companyId: 'company-1',
      baloOwnerUserId: BALO_OWNER_ID,
      company: { id: 'company-1', name: 'Northwind' },
    },
    recipient: { role: 'client', userId: CLIENT_USER_ID },
    ...overrides,
  };
}

describe('resubmitProposalAction', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockRequireUser.mockResolvedValue(USER);
    mockResolveAccess.mockResolvedValue(accessOk());
    mockHoldsDelivery.mockResolvedValue(true);
    mockResolveBookingExpertDisplay.mockResolvedValue({
      firstName: 'Priya',
      lastName: 'Nair',
      partyLabel: 'CloudPeak',
    });
    mockFindCurrent.mockResolvedValue({ ...CURRENT_V1 });
    mockInstallmentsSumTo100.mockReturnValue(true);
    mockSanitizeOverview.mockImplementation((html: string) => html);
    mockSanitizeProject.mockImplementation((html: string) => html);
    mockResubmit.mockResolvedValue({ ...V2_ROW });
    mockSetMilestones.mockResolvedValue([]);
    mockSetInstallments.mockResolvedValue([]);
    mockListDocuments.mockResolvedValue([]);
    mockListClauses.mockResolvedValue([]);
    mockGenerateKey.mockReturnValue('proposal-documents/v2/uploader/fresh-uuid');
    mockCopyObject.mockResolvedValue(undefined);
    mockAddDocument.mockResolvedValue({ id: 'doc-2' });
    mockTransitionRequest.mockResolvedValue({ id: REQUEST_ID });
    mockPublish.mockResolvedValue(undefined);
    mockResolveClientRecipient.mockResolvedValue(CLIENT_USER_ID);
  });

  it('rejects when not signed in', async () => {
    mockRequireUser.mockRejectedValue(new Error('Unauthorized'));
    expect(await resubmitProposalAction(VALID_INPUT)).toEqual({
      success: false,
      error: 'You are not signed in.',
    });
  });

  it('rejects invalid input', async () => {
    expect(await resubmitProposalAction({ ...VALID_INPUT, fromProposalId: 'nope' })).toEqual({
      success: false,
      error: 'Invalid request.',
    });
  });

  it('refuses a viewer who does not hold delivery on the relationship', async () => {
    mockResolveAccess.mockResolvedValue(accessOk({ ctx: { lens: 'client' } }));
    mockHoldsDelivery.mockResolvedValue(false);
    expect(await resubmitProposalAction(VALID_INPUT)).toEqual({
      success: false,
      error: 'Only the expert can resubmit a proposal.',
    });
    expect(mockHoldsDelivery).toHaveBeenCalledWith(USER, accessOk().relationship);
    expect(mockResubmit).not.toHaveBeenCalled();
  });

  it('admits an agency admin who holds delivery and attributes the notification to person @ agency', async () => {
    const admin = { ...USER, id: 'user-admin', firstName: 'Dana', lastName: 'Admin' };
    mockRequireUser.mockResolvedValue({ ...admin, expertProfileId: undefined });
    mockResolveAccess.mockResolvedValue(
      accessOk({ ctx: { lens: 'expert', isInvitedExpert: false } })
    );
    const result = await resubmitProposalAction(VALID_INPUT);
    expect(result.success).toBe(true);
    expect(mockResubmit).toHaveBeenCalled();
    expect(mockResolveBookingExpertDisplay).toHaveBeenCalledWith(EXPERT_PROFILE_ID, {
      from: 'expert_profile',
    });
    expect(mockPublish).toHaveBeenCalledWith(
      'project.proposal_resubmitted',
      expect.objectContaining({ expertName: 'Dana Admin @ CloudPeak' })
    );
    expect(log.info).toHaveBeenCalledWith(
      'Proposal resubmitted',
      expect.objectContaining({ actingForTeammate: true })
    );
  });

  it('attributes the delivering agency expert as person @ agency', async () => {
    const sam = { ...USER, firstName: 'Sam', lastName: 'Rivera' };
    mockRequireUser.mockResolvedValue(sam);
    await resubmitProposalAction(VALID_INPUT);
    expect(mockPublish).toHaveBeenCalledWith(
      'project.proposal_resubmitted',
      expect.objectContaining({ expertName: 'Sam Rivera @ CloudPeak' })
    );
    expect(log.info).toHaveBeenCalledWith(
      'Proposal resubmitted',
      expect.objectContaining({ actingForTeammate: false })
    );
  });

  it('names an independent expert bare when the party label is their own name', async () => {
    mockResolveBookingExpertDisplay.mockResolvedValue({
      firstName: 'Ada',
      lastName: 'Lovelace',
      partyLabel: 'Ada Lovelace',
    });
    await resubmitProposalAction(VALID_INPUT);
    expect(mockPublish).toHaveBeenCalledWith(
      'project.proposal_resubmitted',
      expect.objectContaining({ expertName: 'Ada Lovelace' })
    );
  });

  it('names the actor bare when the expert display fell back to the generic party label', async () => {
    mockResolveBookingExpertDisplay.mockResolvedValue({
      firstName: null,
      lastName: null,
      partyLabel: 'An expert',
    });
    await resubmitProposalAction(VALID_INPUT);
    expect(mockPublish).toHaveBeenCalledWith(
      'project.proposal_resubmitted',
      expect.objectContaining({ expertName: 'Ada Lovelace' })
    );
  });

  it('still publishes, without recipientId, when the access has no client recipient (BAL-720)', async () => {
    mockResolveAccess.mockResolvedValue(accessOk({ recipient: { role: 'expert', userId: 'x' } }));
    await resubmitProposalAction(VALID_INPUT);
    expect(mockResolveClientRecipient).not.toHaveBeenCalled();
    expect(mockPublish).toHaveBeenCalledTimes(1);
    const [event, payload] = mockPublish.mock.calls[0] ?? [];
    expect(event).toBe('project.proposal_resubmitted');
    expect(payload).not.toHaveProperty('recipientId');
    expect(payload).toMatchObject({ companyId: 'company-1', baloOwnerUserId: BALO_OWNER_ID });
  });

  it('bubbles the access guard error', async () => {
    mockResolveAccess.mockResolvedValue({
      ok: false,
      error: 'You do not have access to this conversation.',
    });
    expect(await resubmitProposalAction(VALID_INPUT)).toEqual({
      success: false,
      error: 'You do not have access to this conversation.',
    });
    expect(mockResubmit).not.toHaveBeenCalled();
  });

  it('rejects when there is no current proposal (stale)', async () => {
    mockFindCurrent.mockResolvedValue(undefined);
    expect(await resubmitProposalAction(VALID_INPUT)).toEqual({
      success: false,
      error: 'This proposal has already been resubmitted. Refresh to continue.',
    });
    expect(mockResubmit).not.toHaveBeenCalled();
  });

  it('rejects when the current proposal is not changes_requested (stale)', async () => {
    mockFindCurrent.mockResolvedValue({ ...CURRENT_V1, status: 'submitted' });
    expect(await resubmitProposalAction(VALID_INPUT)).toEqual({
      success: false,
      error: 'This proposal has already been resubmitted. Refresh to continue.',
    });
    expect(mockResubmit).not.toHaveBeenCalled();
  });

  it('rejects when the current proposal id differs from the claimed fromProposalId (stale)', async () => {
    mockFindCurrent.mockResolvedValue({ ...CURRENT_V1, id: 'a-different-id' });
    expect(await resubmitProposalAction(VALID_INPUT)).toEqual({
      success: false,
      error: 'This proposal has already been resubmitted. Refresh to continue.',
    });
    expect(mockResubmit).not.toHaveBeenCalled();
  });

  describe('readiness gates (server-side re-validation)', () => {
    it('rejects an empty overview (post-sanitise)', async () => {
      mockSanitizeOverview.mockReturnValue('');
      const result = await resubmitProposalAction(VALID_INPUT);
      expect(result).toEqual({ success: false, error: 'Add an overview before submitting.' });
      expect(mockResubmit).not.toHaveBeenCalled();
    });

    it('rejects when there are no milestones', async () => {
      const result = await resubmitProposalAction({ ...VALID_INPUT, milestones: [] });
      expect(result.success).toBe(false);
      expect(mockResubmit).not.toHaveBeenCalled();
    });

    it('rejects Fixed when installments do not sum to 100', async () => {
      mockInstallmentsSumTo100.mockReturnValue(false);
      const result = await resubmitProposalAction(VALID_INPUT);
      expect(result).toEqual({ success: false, error: 'Payment installments must total 100%.' });
      expect(mockResubmit).not.toHaveBeenCalled();
    });

    it('rejects Fixed at a zero price', async () => {
      const result = await resubmitProposalAction({ ...VALID_INPUT, priceCents: 0 });
      expect(result).toEqual({
        success: false,
        error: 'Set your project price before submitting.',
      });
      expect(mockResubmit).not.toHaveBeenCalled();
    });

    it('rejects Fixed when the milestone amounts do not add up to the price', async () => {
      const result = await resubmitProposalAction({
        ...VALID_INPUT,
        milestones: [
          { title: 'M1', descriptionHtml: '<p>d</p>', acceptanceCriteria: 'done', valueCents: 100 },
          { title: 'M2', descriptionHtml: '<p>d</p>', acceptanceCriteria: 'done', valueCents: 200 },
        ],
      });
      expect(result).toEqual({
        success: false,
        error: 'Milestone amounts must add up to your project price.',
      });
      expect(mockResubmit).not.toHaveBeenCalled();
    });

    it('accepts Fixed when no milestone carries an amount', async () => {
      const result = await resubmitProposalAction({
        ...VALID_INPUT,
        milestones: [
          {
            title: 'M1',
            descriptionHtml: '<p>d</p>',
            acceptanceCriteria: 'done',
            valueCents: null,
          },
        ],
      });
      expect(result.success).toBe(true);
    });

    it('rejects T&M missing deposit/rate', async () => {
      const result = await resubmitProposalAction({
        ...VALID_INPUT,
        pricingMethod: 'tm',
        installments: [],
        milestones: [{ title: 'M1', valueCents: null }],
      });
      expect(result).toEqual({
        success: false,
        error: 'Add a deposit and an hourly rate before submitting.',
      });
      expect(mockResubmit).not.toHaveBeenCalled();
    });

    it('rejects T&M when a milestone is missing an effort estimate (BAL-294)', async () => {
      const result = await resubmitProposalAction({
        ...VALID_INPUT,
        pricingMethod: 'tm',
        depositCents: 100000,
        rateCents: 20000,
        installments: [],
        milestones: [{ title: 'M1', valueCents: null, estimatedMinutes: null }],
      });
      expect(result).toEqual({
        success: false,
        error: 'Every milestone needs an effort estimate.',
      });
      expect(mockResubmit).not.toHaveBeenCalled();
    });
  });

  it('sanitises overview + each milestone description before the version bump', async () => {
    mockSanitizeOverview.mockReturnValue('<p>clean</p>');
    mockSanitizeProject.mockReturnValue('<p>cleanm</p>');
    const result = await resubmitProposalAction(VALID_INPUT);

    expect(result).toEqual({
      success: true,
      proposalId: V2_ID,
      version: 2,
      expertProfileId: EXPERT_PROFILE_ID,
      analytics: {
        priceCents: 500000,
        currency: 'aud',
        assumptionCount: 0,
        exclusionCount: 0,
        additionalTermCount: 0,
      },
    });

    expect(mockSanitizeOverview).toHaveBeenCalledWith('<p>scope</p>');
    expect(mockSanitizeProject).toHaveBeenCalledWith('<p>d</p>');

    // The cleaned overview AND the cleaned milestone/installment sets are passed to
    // `resubmit` (which writes the children atomically with the header). The action
    // no longer calls the child `setForProposal` repos.
    expect(mockResubmit).toHaveBeenCalledWith(
      expect.objectContaining({
        relationshipId: REL_ID,
        overview: '<p>clean</p>',
        milestones: [
          {
            title: 'M1',
            descriptionHtml: '<p>cleanm</p>',
            acceptanceCriteria: 'done',
            valueCents: 500000,
            estimatedMinutes: null,
          },
        ],
        installments: [{ label: 'Upfront', pct: 100 }],
      })
    );
    expect(mockSetMilestones).not.toHaveBeenCalled();
    expect(mockSetInstallments).not.toHaveBeenCalled();
  });

  describe('clauses', () => {
    const CLAUSES = [
      { kind: 'assumption' as const, body: 'Sandbox provided' },
      { kind: 'exclusion' as const, body: 'a\nb ' },
      { kind: 'exclusion' as const, body: '  ' },
      { kind: 'additional_term' as const, body: 'Net 14' },
    ];

    it('passes the payload clauses, normalised and blank-free, to the version bump', async () => {
      const result = await resubmitProposalAction({ ...VALID_INPUT, clauses: CLAUSES });

      expect(mockResubmit).toHaveBeenCalledWith(
        expect.objectContaining({
          clauses: [
            { kind: 'assumption', body: 'Sandbox provided' },
            { kind: 'exclusion', body: 'a b' },
            { kind: 'additional_term', body: 'Net 14' },
          ],
        })
      );
      expect(mockListClauses).not.toHaveBeenCalled();
      expect(result).toMatchObject({
        success: true,
        analytics: { assumptionCount: 1, exclusionCount: 1, additionalTermCount: 1 },
      });
    });

    it('sends an empty set when the payload clears every list', async () => {
      const result = await resubmitProposalAction({ ...VALID_INPUT, clauses: [] });

      expect(mockResubmit).toHaveBeenCalledWith(expect.objectContaining({ clauses: [] }));
      expect(mockListClauses).not.toHaveBeenCalled();
      expect(result).toMatchObject({
        success: true,
        analytics: { assumptionCount: 0, exclusionCount: 0, additionalTermCount: 0 },
      });
    });

    it('carries the previous version’s clauses over when the payload has none', async () => {
      mockListClauses.mockResolvedValue([
        { id: 'k1', kind: 'assumption', sortOrder: 0, body: 'Sandbox provided' },
        { id: 'k2', kind: 'additional_term', sortOrder: 0, body: 'Net 14' },
        { id: 'k3', kind: 'additional_term', sortOrder: 1, body: 'Travel at cost' },
      ]);

      const result = await resubmitProposalAction(VALID_INPUT);

      expect(mockListClauses).toHaveBeenCalledWith(V1_ID);
      expect(mockResubmit).toHaveBeenCalledWith(
        expect.objectContaining({
          clauses: [
            { kind: 'assumption', body: 'Sandbox provided' },
            { kind: 'additional_term', body: 'Net 14' },
            { kind: 'additional_term', body: 'Travel at cost' },
          ],
        })
      );
      expect(result).toMatchObject({
        success: true,
        analytics: { assumptionCount: 1, exclusionCount: 0, additionalTermCount: 2 },
      });
    });

    it('refuses 21 items of one kind', async () => {
      const clauses = Array.from({ length: 21 }, () => ({ kind: 'exclusion' as const, body: 'x' }));
      expect(await resubmitProposalAction({ ...VALID_INPUT, clauses })).toEqual({
        success: false,
        error: 'Invalid request.',
      });
      expect(mockResubmit).not.toHaveBeenCalled();
    });

    it('does not pass the retired exclusions header to the version bump', async () => {
      await resubmitProposalAction({ ...VALID_INPUT, clauses: [] });
      expect(mockResubmit.mock.calls[0]?.[0]).not.toHaveProperty('exclusions');
    });
  });

  it('returns the relationship expert profile id (analytics expert_id) on success', async () => {
    const result = await resubmitProposalAction(VALID_INPUT);
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.expertProfileId).toBe(EXPERT_PROFILE_ID);
    }
  });

  it('executes the repo calls in order: resubmit (children atomic) → doc carryover', async () => {
    mockListDocuments.mockResolvedValue([
      {
        id: 'doc-1',
        r2Key: 'proposal-documents/v1/uploader/old-uuid',
        fileName: 'spec.pdf',
        contentType: 'application/pdf',
        sizeBytes: 1234,
        kind: 'terms',
        uploadedByUserId: UPLOADER_ID,
      },
    ]);

    const order: string[] = [];
    mockResubmit.mockImplementation(async () => {
      order.push('resubmit');
      return { ...V2_ROW };
    });
    mockCopyObject.mockImplementation(async () => {
      order.push('copyObject');
    });
    mockAddDocument.mockImplementation(async () => {
      order.push('addDocument');
      return { id: 'doc-2' };
    });

    await resubmitProposalAction(VALID_INPUT);

    // Children are written inside resubmit's transaction; doc carryover runs after.
    expect(order).toEqual(['resubmit', 'copyObject', 'addDocument']);
    // A carried-over document is always an attachment, whatever kind v1's row held.
    expect(mockAddDocument).toHaveBeenCalledWith(expect.objectContaining({ kind: 'ref' }));
    expect(mockSetMilestones).not.toHaveBeenCalled();
    expect(mockSetInstallments).not.toHaveBeenCalled();

    // Carryover copies the source object to a FRESH key, then registers it on v2.
    expect(mockGenerateKey).toHaveBeenCalledWith(V2_ID, UPLOADER_ID);
    expect(mockCopyObject).toHaveBeenCalledWith(
      'proposal-documents/v1/uploader/old-uuid',
      'proposal-documents/v2/uploader/fresh-uuid'
    );
    expect(mockAddDocument).toHaveBeenCalledWith({
      proposalId: V2_ID,
      r2Key: 'proposal-documents/v2/uploader/fresh-uuid',
      fileName: 'spec.pdf',
      contentType: 'application/pdf',
      sizeBytes: 1234,
      kind: 'ref',
      uploadedByUserId: UPLOADER_ID,
    });
  });

  it('continues (warn + skip) when a document copy fails — the resubmit still succeeds', async () => {
    mockListDocuments.mockResolvedValue([
      {
        id: 'doc-1',
        r2Key: 'proposal-documents/v1/uploader/old-uuid',
        fileName: 'spec.pdf',
        contentType: 'application/pdf',
        sizeBytes: 1234,
        kind: 'attachment',
        uploadedByUserId: UPLOADER_ID,
      },
    ]);
    mockCopyObject.mockRejectedValue(new Error('R2 unreachable'));

    const result = await resubmitProposalAction(VALID_INPUT);

    // The action still succeeds — a missing attachment must not fail the resubmit.
    expect(result.success).toBe(true);
    // Header + children were already committed atomically by resubmit (the action
    // does not call the child setForProposal repos).
    expect(mockResubmit).toHaveBeenCalledTimes(1);
    expect(mockSetMilestones).not.toHaveBeenCalled();
    expect(mockSetInstallments).not.toHaveBeenCalled();
    // The failed copy was error-logged and skipped (no addDocument).
    expect(mockAddDocument).not.toHaveBeenCalled();
    expect(log.error).toHaveBeenCalledWith(
      'Proposal document carryover failed (skipped)',
      expect.any(Object)
    );
  });

  it('publishes the client notification with the versioned correlationId + recipientId', async () => {
    await resubmitProposalAction(VALID_INPUT);
    expect(mockPublish).toHaveBeenCalledWith('project.proposal_resubmitted', {
      correlationId: `${V2_ID}--v2`,
      projectRequestId: REQUEST_ID,
      relationshipId: REL_ID,
      recipientId: CLIENT_USER_ID,
      expertName: 'Ada Lovelace @ CloudPeak',
      projectTitle: 'CPQ implementation',
      version: 2,
      priceCents: 500000,
      currency: 'aud',
      companyId: 'company-1',
      baloOwnerUserId: BALO_OWNER_ID,
      clientCompanyName: 'Northwind',
      submitterLabel: 'Ada @ CloudPeak',
    });
  });

  it('passes the request and the creator candidate to the client recipient rule', async () => {
    await resubmitProposalAction(VALID_INPUT);
    expect(mockResolveClientRecipient).toHaveBeenCalledWith({
      id: REQUEST_ID,
      companyId: 'company-1',
      createdByUserId: CLIENT_USER_ID,
    });
  });

  it('addresses the notice to the company owner when the creator left (BAL-690)', async () => {
    mockResolveClientRecipient.mockResolvedValue('owner-user');
    await resubmitProposalAction(VALID_INPUT);
    expect(mockPublish).toHaveBeenCalledWith(
      'project.proposal_resubmitted',
      expect.objectContaining({ recipientId: 'owner-user' })
    );
  });

  it('commits the resubmit and publishes without recipientId when no client recipient resolves', async () => {
    mockResolveClientRecipient.mockResolvedValue(undefined);
    const result = await resubmitProposalAction(VALID_INPUT);
    expect(result.success).toBe(true);
    expect(mockPublish).toHaveBeenCalledTimes(1);
    expect(mockPublish.mock.calls[0]?.[1]).not.toHaveProperty('recipientId');
  });

  it('does NOT advance the relationship or the request aggregate', async () => {
    await resubmitProposalAction(VALID_INPUT);
    expect(mockAdvanceRelationship).not.toHaveBeenCalled();
    expect(mockTransitionRequest).not.toHaveBeenCalled();
  });

  it('maps a stale resubmit (proposal transition) to stale copy', async () => {
    mockResubmit.mockRejectedValue(new InvalidProposalTransitionError());
    expect(await resubmitProposalAction(VALID_INPUT)).toEqual({
      success: false,
      error: 'This proposal has already been resubmitted. Refresh to continue.',
    });
  });

  it('maps a stale resubmit (relationship transition) to stale copy', async () => {
    mockResubmit.mockRejectedValue(new InvalidRelationshipTransitionError());
    expect(await resubmitProposalAction(VALID_INPUT)).toEqual({
      success: false,
      error: 'This proposal has already been resubmitted. Refresh to continue.',
    });
  });

  it('maps a repo coherence rejection to generic copy + an analytics coherence payload', async () => {
    mockResubmit.mockRejectedValue(new ProposalCoherenceError('installments_not_100'));
    const result = await resubmitProposalAction(VALID_INPUT);

    expect(result).toEqual({
      success: false,
      error:
        "This proposal's pricing is incomplete or inconsistent. Refresh and re-check the pricing details before resubmitting.",
      coherence: {
        rule: 'installments_not_100',
        pricingMethod: 'fixed',
        proposalId: V1_ID,
        relationshipId: REL_ID,
      },
    });
    if (!result.success) expect(result.error).not.toContain('installments_not_100');
    expect(log.warn).toHaveBeenCalledWith('Proposal coherence rejected', {
      rule: 'installments_not_100',
      pricingMethod: 'fixed',
      proposalId: V1_ID,
      relationshipId: REL_ID,
    });
  });

  it('maps an unexpected failure to the generic error and logs it (outer catch)', async () => {
    mockResubmit.mockRejectedValue(new Error('db down'));
    expect(await resubmitProposalAction(VALID_INPUT)).toEqual({
      success: false,
      error: 'Could not resubmit your proposal. Please try again.',
    });
    expect(log.error).toHaveBeenCalledWith('Resubmit proposal failed', expect.any(Object));
  });

  // fix round R1 — `proposalsRepository.resubmit` is one of the twelve writers serialised on
  // the per-request advisory lock (`_shared/request-lock.ts`) — the LIVE insert-based producer
  // of open proposals (orchestrator D3).
  it('maps a Postgres lock timeout (55P03) to retryable copy and a WARN, not an error', async () => {
    mockResubmit.mockRejectedValue(
      Object.assign(new Error('canceling statement due to lock timeout'), { code: '55P03' })
    );
    const result = await resubmitProposalAction(VALID_INPUT);
    expect(result).toEqual({
      success: false,
      error: 'Something ran at the same moment — please try again.',
    });
    expect(log.warn).toHaveBeenCalledWith(
      'Proposal resubmit aborted by lock contention — retryable',
      expect.objectContaining({
        requestId: REQUEST_ID,
        relationshipId: REL_ID,
        fromProposalId: V1_ID,
      })
    );
    expect(log.error).not.toHaveBeenCalled();
  });

  it('logs the business event after the version bump', async () => {
    await resubmitProposalAction(VALID_INPUT);
    expect(log.info).toHaveBeenCalledWith('Proposal resubmitted', expect.any(Object));
  });

  it('does not fail the action when the notification publish rejects', async () => {
    mockPublish.mockRejectedValue(new Error('engine down'));
    const result = await resubmitProposalAction(VALID_INPUT);
    expect(result.success).toBe(true);
  });
});
