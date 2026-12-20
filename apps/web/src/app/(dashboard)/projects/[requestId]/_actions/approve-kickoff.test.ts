import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { PlatformCapability } from '@balo/shared/authz';

const REQUEST_ID = 'a0000000-0000-4000-8000-000000000001';
const REL_ID = 'b0000000-0000-4000-8000-000000000002';
const PROPOSAL_ID = 'c0000000-0000-4000-8000-000000000003';
const EXPERT_PROFILE_ID = 'd0000000-0000-4000-8000-000000000004';
const ENGAGEMENT_ID = 'e0000000-0000-4000-8000-000000000005';
const CLIENT_USER_ID = 'f0000000-0000-4000-8000-000000000006';

vi.mock('server-only', () => ({}));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));

const mockGetCurrentUser = vi.fn();
vi.mock('@/lib/auth/session', () => ({
  getCurrentUser: () => mockGetCurrentUser(),
}));

/**
 * BAL-558 — the LIVE-ROW platform gate `requireRequestStaffCapability` runs after its
 * synchronous session check. Mocked to GRANT by default, so every pre-existing case below still
 * exercises exactly what it did before: the session gate is still what decides them.
 */
const mockActorHoldsLive = vi.fn<
  (userId: string, capability: PlatformCapability) => Promise<boolean>
>(async () => true);
vi.mock('@/lib/authz/live-platform-capability', () => ({
  actorHoldsPlatformCapability: (userId: string, capability: PlatformCapability) =>
    mockActorHoldsLive(userId, capability),
}));

const mockPublish = vi.fn();
vi.mock('@/lib/notifications/publish', () => ({
  publishNotificationEvent: (...args: unknown[]) => mockPublish(...args),
}));

const {
  mockFindByIdWithRelations,
  mockFindCurrentByRelationship,
  mockListInstallments,
  mockMaterializeFromKickoff,
  InvalidStatusTransitionError,
  KickoffGatesIncompleteError,
  TaxNotLockedError,
  EngagementTermsCoherenceError,
  ExpertNoLongerAvailableError,
} = vi.hoisted(() => {
  class InvalidStatusTransitionError extends Error {}
  class KickoffGatesIncompleteError extends Error {}
  class TaxNotLockedError extends Error {}
  class ExpertNoLongerAvailableError extends Error {}
  class EngagementTermsCoherenceError extends Error {
    public readonly rule: string;
    constructor(rule: string, message?: string) {
      super(message ?? rule);
      this.name = 'EngagementTermsCoherenceError';
      this.rule = rule;
    }
  }
  return {
    mockFindByIdWithRelations: vi.fn(),
    mockFindCurrentByRelationship: vi.fn(),
    mockListInstallments: vi.fn(),
    mockMaterializeFromKickoff: vi.fn(),
    InvalidStatusTransitionError,
    KickoffGatesIncompleteError,
    TaxNotLockedError,
    EngagementTermsCoherenceError,
    ExpertNoLongerAvailableError,
  };
});

vi.mock('@balo/db', () => ({
  proposalsRepository: {
    findCurrentByRelationship: (...a: unknown[]) => mockFindCurrentByRelationship(...a),
  },
  proposalPaymentInstallmentsRepository: {
    listByProposal: (...a: unknown[]) => mockListInstallments(...a),
  },
  projectRequestsRepository: {
    findByIdWithRelations: (...a: unknown[]) => mockFindByIdWithRelations(...a),
  },
  projectEngagementsRepository: {
    materializeFromKickoff: (...a: unknown[]) => mockMaterializeFromKickoff(...a),
  },
  InvalidStatusTransitionError,
  KickoffGatesIncompleteError,
  TaxNotLockedError,
  EngagementTermsCoherenceError,
  ExpertNoLongerAvailableError,
}));

const mockResolveClientRecipient = vi.fn();
vi.mock('@/lib/project-request/request-client-recipient', () => ({
  resolveRequestClientRecipientId: (...args: unknown[]) => mockResolveClientRecipient(...args),
}));
import { approveKickoffAction } from './approve-kickoff';
import { revalidatePath } from 'next/cache';
import { log } from '@/lib/logging';

const ADMIN = { id: 'user-admin', platformRole: 'admin' as const };
const PERMISSION_DENIED = 'You do not have permission to do this.';

const VALID_INPUT = { requestId: REQUEST_ID, relationshipId: REL_ID };
const GATES_INCOMPLETE =
  'The client needs to add billing details, and the upfront invoice must be raised first.';

const PROPOSAL = {
  id: PROPOSAL_ID,
  status: 'accepted',
  isCurrent: true,
  pricingMethod: 'fixed',
  priceCents: 500000,
  currency: 'aud',
  depositCents: 100000,
  rateCents: null,
  cadence: null,
  baloFeeBps: 3000,
};

function requestGraph(overrides: Record<string, unknown> = {}) {
  return {
    id: REQUEST_ID,
    status: 'accepted',
    companyId: 'company-1',
    title: 'CPQ implementation',
    createdByUserId: CLIENT_USER_ID,
    clientBillingConfirmedAt: new Date('2026-06-01T00:00:00Z'),
    upfrontInvoiceRaisedAt: new Date('2026-06-02T00:00:00Z'),
    company: { id: 'company-1', name: 'Acme Corp' },
    createdByUser: { id: CLIENT_USER_ID, firstName: 'Grace', lastName: 'Hopper' },
    relationships: [
      {
        id: REL_ID,
        expertProfileId: EXPERT_PROFILE_ID,
        status: 'accepted',
        expertProfile: { id: EXPERT_PROFILE_ID, user: { firstName: 'Ada', lastName: 'Lovelace' } },
      },
    ],
    ...overrides,
  };
}

describe('approveKickoffAction', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetCurrentUser.mockResolvedValue(ADMIN);
    mockActorHoldsLive.mockImplementation(async () => true);
    mockFindByIdWithRelations.mockResolvedValue(requestGraph());
    mockFindCurrentByRelationship.mockResolvedValue({ ...PROPOSAL });
    mockListInstallments.mockResolvedValue([{ pct: 30 }, { pct: 70 }]);
    mockMaterializeFromKickoff.mockResolvedValue({
      engagement: { id: ENGAGEMENT_ID },
      request: { id: REQUEST_ID, status: 'kickoff_approved' },
      // BAL-431 (Ruling 2) — the losing-track closure count `commitKickoff` now destructures
      // and logs. Empty on this single-track fixture.
      closedRelationshipIds: [],
      // BAL-616 — the won thread's live calls re-anchored onto the engagement in the same tx.
      reanchoredMeetingIds: ['meeting-1', 'meeting-2'],
    });
    mockPublish.mockResolvedValue(undefined);
    mockResolveClientRecipient.mockResolvedValue(CLIENT_USER_ID);
  });

  it('denies an unauthenticated caller; no repo/publish/revalidate call', async () => {
    mockGetCurrentUser.mockResolvedValue(null);
    expect(await approveKickoffAction(VALID_INPUT)).toEqual({
      success: false,
      error: PERMISSION_DENIED,
    });
    expect(mockFindByIdWithRelations).not.toHaveBeenCalled();
    expect(mockMaterializeFromKickoff).not.toHaveBeenCalled();
    expect(mockPublish).not.toHaveBeenCalled();
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it('denies a session-uncapable caller (platformRole "user"); live gate NOT called', async () => {
    mockGetCurrentUser.mockResolvedValue({ id: 'user-1', platformRole: 'user' });
    expect(await approveKickoffAction(VALID_INPUT)).toEqual({
      success: false,
      error: PERMISSION_DENIED,
    });
    expect(mockActorHoldsLive).not.toHaveBeenCalled();
    expect(mockMaterializeFromKickoff).not.toHaveBeenCalled();
  });

  it('BAL-560/BAL-558: denies when the LIVE row has revoked the capability, though the cookie still grants', async () => {
    mockActorHoldsLive.mockResolvedValueOnce(false);
    expect(await approveKickoffAction(VALID_INPUT)).toEqual({
      success: false,
      error: PERMISSION_DENIED,
    });
    expect(mockFindByIdWithRelations).not.toHaveBeenCalled();
    expect(mockMaterializeFromKickoff).not.toHaveBeenCalled();
    expect(mockPublish).not.toHaveBeenCalled();
    expect(revalidatePath).not.toHaveBeenCalled();
    expect(mockFindCurrentByRelationship).not.toHaveBeenCalled();
    expect(mockActorHoldsLive).toHaveBeenCalledWith(ADMIN.id, 'manage_any_kickoff_gate');
  });

  it('ordering: an uncapable caller with INVALID input gets the permission denial, not the validation message', async () => {
    mockGetCurrentUser.mockResolvedValue({ id: 'user-1', platformRole: 'user' });
    expect(await approveKickoffAction({ ...VALID_INPUT, relationshipId: 'nope' })).toEqual({
      success: false,
      error: PERMISSION_DENIED,
    });
  });

  it('a thrown session read resolves to the permission denial, not an unhandled rejection', async () => {
    mockGetCurrentUser.mockRejectedValueOnce(new Error('bad seal'));
    await expect(approveKickoffAction(VALID_INPUT)).resolves.toEqual({
      success: false,
      error: PERMISSION_DENIED,
    });
  });

  it('rejects invalid input', async () => {
    expect(await approveKickoffAction({ ...VALID_INPUT, relationshipId: 'nope' })).toEqual({
      success: false,
      error: 'Invalid request.',
    });
    expect(mockMaterializeFromKickoff).not.toHaveBeenCalled();
  });

  it('rejects when the request no longer exists', async () => {
    mockFindByIdWithRelations.mockResolvedValue(undefined);
    expect(await approveKickoffAction(VALID_INPUT)).toEqual({
      success: false,
      error: 'Invalid request.',
    });
    expect(mockMaterializeFromKickoff).not.toHaveBeenCalled();
  });

  it('rejects a stale request status (not accepted)', async () => {
    mockFindByIdWithRelations.mockResolvedValue(requestGraph({ status: 'proposal_submitted' }));
    expect(await approveKickoffAction(VALID_INPUT)).toEqual({
      success: false,
      error: 'This request is no longer awaiting kickoff approval.',
    });
    expect(mockMaterializeFromKickoff).not.toHaveBeenCalled();
  });

  it('rejects when the claimed relationship is not the accepted one', async () => {
    mockFindByIdWithRelations.mockResolvedValue(
      requestGraph({
        relationships: [
          {
            id: 'other-rel',
            expertProfileId: EXPERT_PROFILE_ID,
            status: 'accepted',
            expertProfile: {
              id: EXPERT_PROFILE_ID,
              user: { firstName: 'Ada', lastName: 'Lovelace' },
            },
          },
        ],
      })
    );
    expect(await approveKickoffAction(VALID_INPUT)).toEqual({
      success: false,
      error: 'This request is no longer awaiting kickoff approval.',
    });
    expect(mockMaterializeFromKickoff).not.toHaveBeenCalled();
  });

  it('rejects while client billing is unconfirmed', async () => {
    mockFindByIdWithRelations.mockResolvedValue(requestGraph({ clientBillingConfirmedAt: null }));
    expect(await approveKickoffAction(VALID_INPUT)).toEqual({
      success: false,
      error: GATES_INCOMPLETE,
    });
    expect(mockMaterializeFromKickoff).not.toHaveBeenCalled();
  });

  it('rejects while the upfront invoice is unraised on a proposal with money due upfront', async () => {
    mockFindByIdWithRelations.mockResolvedValue(requestGraph({ upfrontInvoiceRaisedAt: null }));
    expect(await approveKickoffAction(VALID_INPUT)).toEqual({
      success: false,
      error: GATES_INCOMPLETE,
    });
    expect(mockListInstallments).toHaveBeenCalledWith(PROPOSAL_ID);
    expect(mockMaterializeFromKickoff).not.toHaveBeenCalled();
  });

  it('approves without an invoice when nothing is due upfront', async () => {
    mockFindByIdWithRelations.mockResolvedValue(requestGraph({ upfrontInvoiceRaisedAt: null }));
    mockListInstallments.mockResolvedValue([{ pct: 0 }, { pct: 100 }]);
    expect(await approveKickoffAction(VALID_INPUT)).toEqual({
      success: true,
      engagementId: ENGAGEMENT_ID,
    });
    expect(mockMaterializeFromKickoff).toHaveBeenCalledTimes(1);
  });

  it('rejects a missing accepted current proposal', async () => {
    mockFindCurrentByRelationship.mockResolvedValue(undefined);
    expect(await approveKickoffAction(VALID_INPUT)).toEqual({
      success: false,
      error: 'This request is no longer awaiting kickoff approval.',
    });
    expect(mockMaterializeFromKickoff).not.toHaveBeenCalled();
  });

  it('rejects a stale (non-accepted) current proposal', async () => {
    mockFindCurrentByRelationship.mockResolvedValue({ ...PROPOSAL, status: 'submitted' });
    expect(await approveKickoffAction(VALID_INPUT)).toEqual({
      success: false,
      error: 'This request is no longer awaiting kickoff approval.',
    });
    expect(mockMaterializeFromKickoff).not.toHaveBeenCalled();
  });

  it('rejects a non-current proposal', async () => {
    mockFindCurrentByRelationship.mockResolvedValue({ ...PROPOSAL, isCurrent: false });
    expect(await approveKickoffAction(VALID_INPUT)).toEqual({
      success: false,
      error: 'This request is no longer awaiting kickoff approval.',
    });
    expect(mockMaterializeFromKickoff).not.toHaveBeenCalled();
  });

  it('approves: materialises the engagement, publishes the notification, and returns the engagementId', async () => {
    const result = await approveKickoffAction(VALID_INPUT);

    expect(result).toEqual({ success: true, engagementId: ENGAGEMENT_ID });

    // Snapshots the accepted proposal's commercial terms into the engagement.
    expect(mockMaterializeFromKickoff).toHaveBeenCalledWith({
      requestId: REQUEST_ID,
      companyId: 'company-1',
      expertProfileId: EXPERT_PROFILE_ID,
      sourceProposalId: PROPOSAL_ID,
      relationshipId: REL_ID,
      approvingAdminUserId: 'user-admin',
      pricingMethod: 'fixed',
      priceCents: 500000,
      currency: 'aud',
      depositCents: 100000,
      rateCents: undefined,
      cadence: undefined,
      baloFeeBps: 3000,
    });

    // Publishes the kickoff-approved notification with the exact payload.
    expect(mockPublish).toHaveBeenCalledWith('project.kickoff_approved', {
      correlationId: REQUEST_ID,
      projectRequestId: REQUEST_ID,
      relationshipId: REL_ID,
      expertProfileId: EXPERT_PROFILE_ID,
      recipientId: CLIENT_USER_ID,
      title: 'CPQ implementation',
      expertName: 'Ada Lovelace',
      clientName: 'Grace Hopper',
      clientCompanyName: 'Acme Corp',
      engagementId: ENGAGEMENT_ID,
    });

    expect(log.info).toHaveBeenCalledWith(
      'Kickoff approved',
      expect.objectContaining({ reanchoredCallCount: 2, closedTrackCount: 0 })
    );

    expect(revalidatePath).toHaveBeenCalledWith(`/projects/${REQUEST_ID}`);
    expect(revalidatePath).toHaveBeenCalledWith(`/projects/${REQUEST_ID}/proposal/${REL_ID}`);
  });

  it('falls back to name placeholders when the graph has no names', async () => {
    mockFindByIdWithRelations.mockResolvedValue(
      requestGraph({
        createdByUser: { id: CLIENT_USER_ID, firstName: null, lastName: null },
        company: null,
        relationships: [
          {
            id: REL_ID,
            expertProfileId: EXPERT_PROFILE_ID,
            status: 'accepted',
            expertProfile: {
              id: EXPERT_PROFILE_ID,
              user: { firstName: null, lastName: null },
            },
          },
        ],
      })
    );
    await approveKickoffAction(VALID_INPUT);
    expect(mockPublish).toHaveBeenCalledWith(
      'project.kickoff_approved',
      expect.objectContaining({
        expertName: 'the expert',
        clientName: 'The client',
        clientCompanyName: 'their company',
      })
    );
  });

  it('maps a benign double-approve race (InvalidStatusTransitionError) to stale copy', async () => {
    mockMaterializeFromKickoff.mockRejectedValue(new InvalidStatusTransitionError());
    expect(await approveKickoffAction(VALID_INPUT)).toEqual({
      success: false,
      error: 'This request is no longer awaiting kickoff approval.',
    });
  });

  it('refuses with clear copy when the expert is no longer live, and announces nothing', async () => {
    mockMaterializeFromKickoff.mockRejectedValue(new ExpertNoLongerAvailableError());
    expect(await approveKickoffAction(VALID_INPUT)).toEqual({
      success: false,
      error:
        'This expert’s login is no longer active, so nobody could deliver this engagement. The kickoff can’t be approved.',
    });
    expect(mockPublish).not.toHaveBeenCalled();
  });

  it('maps a KickoffGatesIncompleteError to the friendly gates copy', async () => {
    mockMaterializeFromKickoff.mockRejectedValue(new KickoffGatesIncompleteError());
    expect(await approveKickoffAction(VALID_INPUT)).toEqual({
      success: false,
      error: GATES_INCOMPLETE,
    });
  });

  it('maps a TaxNotLockedError to the fix-the-rule copy and notifies nobody', async () => {
    mockMaterializeFromKickoff.mockRejectedValue(new TaxNotLockedError());
    expect(await approveKickoffAction(VALID_INPUT)).toEqual({
      success: false,
      error:
        "The tax hasn't locked yet, so the invoice amount isn't final. Fix the tax rule, then try again.",
    });
    expect(mockPublish).not.toHaveBeenCalled();
  });

  it('maps an EngagementTermsCoherenceError to clean terms copy + a warn (defensive, no analytics)', async () => {
    // Should never fire on this path (accept() guarantees coherence), but if it
    // does, surface clean copy instead of an unhandled 500.
    mockMaterializeFromKickoff.mockRejectedValue(
      new EngagementTermsCoherenceError('tm_missing_rate')
    );
    const result = await approveKickoffAction(VALID_INPUT);
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error).toBe(
        "This proposal's commercial terms are inconsistent and can't be turned into an engagement. Please review the proposal pricing."
      );
      // The raw rule must NEVER leak into the user-facing copy.
      expect(result.error).not.toContain('tm_missing_rate');
    }
    expect(log.warn).toHaveBeenCalledWith(
      'Engagement terms coherence rejected at kickoff',
      expect.objectContaining({ rule: 'tm_missing_rate' })
    );
  });

  it('maps an unexpected materialise failure to the generic error and logs it (outer catch)', async () => {
    mockMaterializeFromKickoff.mockRejectedValue(new Error('db down'));
    expect(await approveKickoffAction(VALID_INPUT)).toEqual({
      success: false,
      error: 'Could not approve this kickoff. Please try again.',
    });
    expect(log.error).toHaveBeenCalledWith('Failed to approve kickoff', expect.any(Object));
  });

  it('a re-anchor owner mismatch (BAL-616) takes the generic error branch, never a bespoke one', async () => {
    const mismatch = new Error('call owner differs from the engagement');
    mismatch.name = 'MeetingReanchorOwnerMismatchError';
    mockMaterializeFromKickoff.mockRejectedValue(mismatch);
    expect(await approveKickoffAction(VALID_INPUT)).toEqual({
      success: false,
      error: 'Could not approve this kickoff. Please try again.',
    });
    expect(log.error).toHaveBeenCalledWith(
      'Failed to approve kickoff',
      expect.objectContaining({ error: 'call owner differs from the engagement' })
    );
  });

  // fix round R1 — `projectEngagementsRepository.materializeFromKickoff` is one of the twelve
  // writers serialised on the per-request advisory lock (`_shared/request-lock.ts`) — the
  // single LARGEST transaction of that set.
  it('maps a Postgres lock timeout (55P03) to retryable copy and a WARN, not an error', async () => {
    mockMaterializeFromKickoff.mockRejectedValue(
      Object.assign(new Error('canceling statement due to lock timeout'), { code: '55P03' })
    );
    const result = await approveKickoffAction(VALID_INPUT);
    expect(result).toEqual({
      success: false,
      error: 'Something ran at the same moment — please try again.',
    });
    expect(log.warn).toHaveBeenCalledWith(
      'Kickoff approval aborted by lock contention — retryable',
      expect.objectContaining({ requestId: REQUEST_ID, relationshipId: REL_ID, userId: ADMIN.id })
    );
    expect(log.error).not.toHaveBeenCalled();
  });

  it('addresses the client arm to the resolved recipient (the owner when the creator left)', async () => {
    mockResolveClientRecipient.mockResolvedValue('user-owner');
    await approveKickoffAction(VALID_INPUT);
    expect(mockResolveClientRecipient).toHaveBeenCalledWith(
      expect.objectContaining({ companyId: 'company-1', createdByUserId: CLIENT_USER_ID })
    );
    expect(mockPublish).toHaveBeenCalledWith(
      'project.kickoff_approved',
      expect.objectContaining({ recipientId: 'user-owner' })
    );
  });

  it('still publishes (the expert is told too) when no client recipient resolves, falling back to the creator', async () => {
    mockResolveClientRecipient.mockResolvedValue(undefined);
    const result = await approveKickoffAction(VALID_INPUT);
    expect(result).toEqual({ success: true, engagementId: ENGAGEMENT_ID });
    expect(mockPublish).toHaveBeenCalledWith(
      'project.kickoff_approved',
      expect.objectContaining({ recipientId: CLIENT_USER_ID, expertProfileId: EXPERT_PROFILE_ID })
    );
  });

  it('does not fail the action when the notification publish rejects', async () => {
    mockPublish.mockRejectedValue(new Error('engine down'));
    const result = await approveKickoffAction(VALID_INPUT);
    expect(result).toEqual({ success: true, engagementId: ENGAGEMENT_ID });
  });

  it('does not fire any server-side analytics/track', async () => {
    // The action must NOT import or call a server-side analytics tracker — the
    // component fires PROJECT_KICKOFF_APPROVED client-side. Asserting via module
    // shape: no analytics mock is wired here, and a server track() call would
    // throw on the un-mocked import. A clean happy path is the guarantee.
    const result = await approveKickoffAction(VALID_INPUT);
    expect(result.success).toBe(true);
  });
});
