import { describe, it, expect, vi, beforeEach } from 'vitest';

const REQUEST_ID = 'a0000000-0000-4000-8000-000000000001';
const REL_ID = 'b0000000-0000-4000-8000-000000000002';
const PROPOSAL_ID = 'c0000000-0000-4000-8000-000000000003';
const STAFF_ID = 'e0000000-0000-4000-8000-000000000005';
const EXPERT_PROFILE_ID = 'd0000000-0000-4000-8000-000000000004';

vi.mock('server-only', () => ({}));
const mockRevalidate = vi.fn();
vi.mock('next/cache', () => ({ revalidatePath: (...a: unknown[]) => mockRevalidate(...a) }));

const { MockInvalidTransition } = vi.hoisted(() => ({
  MockInvalidTransition: class extends Error {},
}));

const mockFindRequest = vi.fn();
const mockRequestChanges = vi.fn();
const mockFindLiveLink = vi.fn();
vi.mock('@balo/db', () => ({
  InvalidProposalTransitionError: MockInvalidTransition,
  projectRequestsRepository: { findByIdWithRelations: (...a: unknown[]) => mockFindRequest(...a) },
  proposalShareLinksRepository: {
    findLiveContactLink: (...a: unknown[]) => mockFindLiveLink(...a),
  },
  proposalsRepository: { requestChanges: (...a: unknown[]) => mockRequestChanges(...a) },
}));

const mockRequireOnboardedUser = vi.fn();
vi.mock('@/lib/auth/session', () => ({
  requireOnboardedUser: () => mockRequireOnboardedUser(),
}));

const mockCanSend = vi.fn();
vi.mock('@/lib/authz/send-proposal-to-client', () => ({
  canSendProposalToClient: (...a: unknown[]) => mockCanSend(...a),
}));

const mockAwaits = vi.fn();
vi.mock('@/lib/client-setup/company-awaiting-claim', () => ({
  companyAwaitsClaim: (...a: unknown[]) => mockAwaits(...a),
}));

const mockLoadProposal = vi.fn();
vi.mock('../../../_actions/_shared/load-current-submitted-proposal', () => ({
  loadCurrentSubmittedProposal: (...a: unknown[]) => mockLoadProposal(...a),
}));

const mockPublish = vi.fn();
vi.mock('@/lib/notifications/publish', () => ({
  publishNotificationEvent: (...a: unknown[]) => mockPublish(...a),
}));

const mockTrack = vi.fn();
vi.mock('@/lib/analytics/server', async () => {
  const events = await import('@balo/analytics/events');
  return {
    trackServerAndFlush: (...a: unknown[]) => mockTrack(...a),
    PROPOSAL_SHARING_SERVER_EVENTS: events.PROPOSAL_SHARING_SERVER_EVENTS,
  };
});

const mockLogInfo = vi.fn();
const mockLogError = vi.fn();
vi.mock('@/lib/logging', () => ({
  log: {
    info: (...a: unknown[]) => mockLogInfo(...a),
    error: (...a: unknown[]) => mockLogError(...a),
  },
}));

import { askExpertToRevise } from './ask-expert-to-revise';

const VALID = {
  requestId: REQUEST_ID,
  relationshipId: REL_ID,
  proposalId: PROPOSAL_ID,
  section: 'pricing' as const,
  note: '  Lift the data mapping workshop into scope.  ',
};

function makeRequest(): Record<string, unknown> {
  return {
    id: REQUEST_ID,
    title: 'CRM rebuild',
    companyId: 'co-1',
    relationships: [
      {
        id: REL_ID,
        expertProfileId: EXPERT_PROFILE_ID,
        expertProfile: { user: { firstName: ' Priya ' } },
      },
    ],
  };
}

describe('askExpertToRevise', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockRequireOnboardedUser.mockResolvedValue({ id: STAFF_ID, firstName: 'Luke' });
    mockCanSend.mockResolvedValue(true);
    mockFindRequest.mockResolvedValue(makeRequest());
    mockAwaits.mockResolvedValue(true);
    mockLoadProposal.mockResolvedValue({ id: PROPOSAL_ID, version: 2 });
    mockRequestChanges.mockResolvedValue(undefined);
    mockFindLiveLink.mockResolvedValue(undefined);
    mockPublish.mockResolvedValue(undefined);
  });

  it('refuses forbidden before parsing when the capability is missing', async () => {
    mockCanSend.mockResolvedValue(false);
    await expect(askExpertToRevise({ ...VALID, note: '' })).resolves.toEqual({
      ok: false,
      error: 'forbidden',
    });
    expect(mockFindRequest).not.toHaveBeenCalled();
  });

  it('refuses forbidden without a session', async () => {
    mockRequireOnboardedUser.mockRejectedValue(new Error('no session'));
    await expect(askExpertToRevise(VALID)).resolves.toEqual({ ok: false, error: 'forbidden' });
    expect(mockCanSend).not.toHaveBeenCalled();
  });

  it.each([
    ['an empty note', { ...VALID, note: '   ' }],
    ['a note over the limit', { ...VALID, note: 'x'.repeat(4001) }],
    ['a non-uuid id', { ...VALID, requestId: 'nope' }],
    ['an unknown section', { ...VALID, section: 'colour' as never }],
  ])('returns validation for %s', async (_label, input) => {
    await expect(askExpertToRevise(input)).resolves.toEqual({ ok: false, error: 'validation' });
    expect(mockRequestChanges).not.toHaveBeenCalled();
  });

  it('returns not_found for a missing request or a foreign relationship id', async () => {
    mockFindRequest.mockResolvedValueOnce(undefined);
    await expect(askExpertToRevise(VALID)).resolves.toEqual({ ok: false, error: 'not_found' });
    mockFindRequest.mockResolvedValueOnce({ ...makeRequest(), relationships: [] });
    await expect(askExpertToRevise(VALID)).resolves.toEqual({ ok: false, error: 'not_found' });
    expect(mockRequestChanges).not.toHaveBeenCalled();
  });

  it('returns company_joined once anyone has joined the client company', async () => {
    mockAwaits.mockResolvedValue(false);
    await expect(askExpertToRevise(VALID)).resolves.toEqual({ ok: false, error: 'company_joined' });
    expect(mockAwaits).toHaveBeenCalledWith('co-1');
    expect(mockRequestChanges).not.toHaveBeenCalled();
  });

  it('returns stale when the proposal is not the current submitted one', async () => {
    mockLoadProposal.mockResolvedValue(undefined);
    await expect(askExpertToRevise(VALID)).resolves.toEqual({ ok: false, error: 'stale' });
    expect(mockLoadProposal).toHaveBeenCalledWith(PROPOSAL_ID, REL_ID);
    expect(mockRequestChanges).not.toHaveBeenCalled();
  });

  it('returns stale once the proposal has been sent (a live contact link exists)', async () => {
    mockFindLiveLink.mockResolvedValue({ id: 'link-1' });
    await expect(askExpertToRevise(VALID)).resolves.toEqual({ ok: false, error: 'stale' });
    expect(mockFindLiveLink).toHaveBeenCalledWith(REL_ID);
    expect(mockRequestChanges).not.toHaveBeenCalled();
    expect(mockPublish).not.toHaveBeenCalled();
  });

  it('returns stale on an invalid transition', async () => {
    mockRequestChanges.mockRejectedValue(new MockInvalidTransition('already moved'));
    await expect(askExpertToRevise(VALID)).resolves.toEqual({ ok: false, error: 'stale' });
    expect(mockPublish).not.toHaveBeenCalled();
  });

  it('requests changes, notifies the expert from Balo, tracks and revalidates', async () => {
    await expect(askExpertToRevise(VALID)).resolves.toEqual({
      ok: true,
      expertFirstName: 'Priya',
    });
    expect(mockRequestChanges).toHaveBeenCalledWith({
      proposalId: PROPOSAL_ID,
      requestedByUserId: STAFF_ID,
      section: 'pricing',
      note: 'Lift the data mapping workshop into scope.',
    });
    expect(mockPublish).toHaveBeenCalledWith(
      'project.changes_requested',
      expect.objectContaining({
        correlationId: PROPOSAL_ID,
        expertProfileId: EXPERT_PROFILE_ID,
        clientName: 'Luke @ Balo',
        projectTitle: 'CRM rebuild',
        requestedBy: 'balo',
      })
    );
    expect(mockTrack).toHaveBeenCalledWith('proposal_revision_requested_by_staff', {
      section: 'pricing',
      proposal_version: 2,
      distinct_id: STAFF_ID,
    });
    expect(mockLogInfo).toHaveBeenCalledWith(
      'Staff asked expert to revise proposal',
      expect.objectContaining({ proposalId: PROPOSAL_ID, section: 'pricing' })
    );
    expect(mockRevalidate).toHaveBeenCalledWith(`/projects/${REQUEST_ID}`);
    expect(mockRevalidate).toHaveBeenCalledWith(`/projects/${REQUEST_ID}/proposal/${REL_ID}`);
  });

  it('defaults the section to general and labels a staff member with no first name "Balo"', async () => {
    mockRequireOnboardedUser.mockResolvedValue({ id: STAFF_ID, firstName: null });
    await askExpertToRevise({ ...VALID, section: undefined });
    expect(mockRequestChanges).toHaveBeenCalledWith(
      expect.objectContaining({ section: 'general' })
    );
    expect(mockPublish).toHaveBeenCalledWith(
      'project.changes_requested',
      expect.objectContaining({ clientName: 'Balo' })
    );
  });

  it('does not fail the action when the notification publish rejects', async () => {
    mockPublish.mockRejectedValue(new Error('queue down'));
    await expect(askExpertToRevise(VALID)).resolves.toMatchObject({ ok: true });
  });

  it('logs and returns failed on an unexpected error', async () => {
    mockRequestChanges.mockRejectedValue(new Error('db down'));
    await expect(askExpertToRevise(VALID)).resolves.toEqual({ ok: false, error: 'failed' });
    expect(mockLogError).toHaveBeenCalledWith(
      'Ask expert to revise failed',
      expect.objectContaining({ error: 'db down' })
    );
    expect(mockPublish).not.toHaveBeenCalled();
  });
});
