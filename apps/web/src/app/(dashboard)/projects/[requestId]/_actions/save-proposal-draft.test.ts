import { describe, it, expect, vi, beforeEach } from 'vitest';

const REQUEST_ID = 'a0000000-0000-4000-8000-000000000001';
const REL_ID = 'b0000000-0000-4000-8000-000000000002';
const PROPOSAL_ID = 'c0000000-0000-4000-8000-000000000003';

vi.mock('server-only', () => ({}));

const mockRequireUser = vi.fn();
vi.mock('@/lib/auth/session', () => ({
  requireOnboardedUser: () => mockRequireUser(),
}));

const mockHoldsDelivery = vi.fn();
vi.mock('@/lib/project-request/relationship-delivery', () => ({
  holdsRelationshipDelivery: (...args: unknown[]) => mockHoldsDelivery(...args),
}));

const mockResolveAccess = vi.fn();
vi.mock('@/lib/project-request/resolve-conversation-access', () => ({
  resolveConversationAccess: (...args: unknown[]) => mockResolveAccess(...args),
}));

const {
  mockFindCurrent,
  mockCreateDraft,
  mockUpdateDraft,
  mockSetMilestones,
  mockSetInstallments,
  mockSetClauses,
  ProposalNotDraftError,
  ProposalTrackNotOpenError,
} = vi.hoisted(() => {
  class ProposalNotDraftError extends Error {
    constructor(public readonly status: string | null) {
      super('not a draft');
      this.name = 'ProposalNotDraftError';
    }
  }
  class ProposalTrackNotOpenError extends Error {
    constructor(
      public readonly relationshipId: string,
      public readonly reason: 'relationship_declined' | 'request_closed'
    ) {
      super('track no longer open');
      this.name = 'ProposalTrackNotOpenError';
    }
  }
  return {
    mockFindCurrent: vi.fn(),
    mockCreateDraft: vi.fn(),
    mockUpdateDraft: vi.fn(),
    mockSetMilestones: vi.fn(),
    mockSetInstallments: vi.fn(),
    mockSetClauses: vi.fn(),
    ProposalNotDraftError,
    ProposalTrackNotOpenError,
  };
});

vi.mock('@balo/db', () => ({
  proposalsRepository: {
    findCurrentByRelationship: (...a: unknown[]) => mockFindCurrent(...a),
    createDraft: (...a: unknown[]) => mockCreateDraft(...a),
    updateDraft: (...a: unknown[]) => mockUpdateDraft(...a),
  },
  proposalMilestonesRepository: { setForProposal: (...a: unknown[]) => mockSetMilestones(...a) },
  proposalPaymentInstallmentsRepository: {
    setForProposal: (...a: unknown[]) => mockSetInstallments(...a),
  },
  proposalClausesRepository: { setForProposal: (...a: unknown[]) => mockSetClauses(...a) },
  ProposalNotDraftError,
  ProposalTrackNotOpenError,
}));

import { z } from 'zod';
import { saveProposalDraftAction } from './save-proposal-draft';
import { proposalDraftBaseFields, toClauseInputs } from './proposal-schema';
import { log } from '@/lib/logging';

const USER = { id: 'user-expert', firstName: 'Ada', lastName: 'L' };

const VALID_INPUT = {
  requestId: REQUEST_ID,
  relationshipId: REL_ID,
  overview: '<p>scope</p>',
  pricingMethod: 'fixed' as const,
  priceCents: 0,
  milestones: [{ title: 'M1', descriptionHtml: '<p>d</p>', valueCents: 1000 }],
  installments: [{ label: 'Upfront', pct: 100 }],
};

/** Every optional header field the composer clears by sending `null`. */
const CLEARED_HEADER = {
  timeframeWeeks: null,
  depositCents: null,
  rateCents: null,
  cadence: null,
};

describe('proposalDraftBaseFields', () => {
  const schema = z.object(proposalDraftBaseFields);

  it('accepts null for every optional header field', () => {
    const parsed = schema.safeParse({ ...VALID_INPUT, ...CLEARED_HEADER });
    expect(parsed.success).toBe(true);
    expect(parsed.data).toMatchObject(CLEARED_HEADER);
  });

  it('still accepts the optional header fields omitted', () => {
    expect(schema.safeParse(VALID_INPUT).success).toBe(true);
  });

  it('strips a stale tab’s exclusions key rather than failing', () => {
    const parsed = schema.safeParse({ ...VALID_INPUT, exclusions: '<p>old</p>' });
    expect(parsed.success).toBe(true);
    expect(parsed.data).not.toHaveProperty('exclusions');
  });

  it('accepts 20 items of one kind and rejects 21', () => {
    const items = (count: number): { kind: 'assumption'; body: string }[] =>
      Array.from({ length: count }, () => ({ kind: 'assumption' as const, body: 'x' }));
    expect(schema.safeParse({ ...VALID_INPUT, clauses: items(20) }).success).toBe(true);
    const tooMany = schema.safeParse({ ...VALID_INPUT, clauses: items(21) });
    expect(tooMany.success).toBe(false);
    expect(JSON.stringify(tooMany.error?.issues)).toContain('A list holds up to 20 items.');
  });

  it('counts each kind on its own, so 20 of each of the three kinds is accepted', () => {
    const clauses = (['assumption', 'exclusion', 'additional_term'] as const).flatMap((kind) =>
      Array.from({ length: 20 }, () => ({ kind, body: 'x' }))
    );
    expect(schema.safeParse({ ...VALID_INPUT, clauses }).success).toBe(true);
  });

  it('rejects a body over 500 characters and accepts exactly 500', () => {
    const withBody = (body: string): unknown => ({
      ...VALID_INPUT,
      clauses: [{ kind: 'exclusion', body }],
    });
    expect(schema.safeParse(withBody('x'.repeat(500))).success).toBe(true);
    expect(schema.safeParse(withBody('x'.repeat(501))).success).toBe(false);
  });

  it('rejects an unknown clause kind', () => {
    const parsed = schema.safeParse({ ...VALID_INPUT, clauses: [{ kind: 'other', body: 'x' }] });
    expect(parsed.success).toBe(false);
  });
});

describe('toClauseInputs', () => {
  it('normalises line breaks, drops blank items and keeps the order', () => {
    expect(
      toClauseInputs([
        { kind: 'exclusion', body: 'a\nb ' },
        { kind: 'assumption', body: '   ' },
        { kind: 'additional_term', body: 'Net 14' },
        { kind: 'assumption', body: '\n\n' },
        { kind: 'assumption', body: 'Two rounds of review' },
      ])
    ).toEqual([
      { kind: 'exclusion', body: 'a b' },
      { kind: 'additional_term', body: 'Net 14' },
      { kind: 'assumption', body: 'Two rounds of review' },
    ]);
  });

  it('returns an empty list for an empty input', () => {
    expect(toClauseInputs([])).toEqual([]);
  });
});

describe('saveProposalDraftAction', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockRequireUser.mockResolvedValue(USER);
    mockResolveAccess.mockResolvedValue({
      ok: true,
      ctx: { lens: 'expert' },
      relationship: { id: 'rel', expertProfileId: 'expert-profile-1' },
    });
    mockHoldsDelivery.mockResolvedValue(true);
    mockFindCurrent.mockResolvedValue(undefined);
    mockCreateDraft.mockResolvedValue({ id: PROPOSAL_ID });
    mockUpdateDraft.mockResolvedValue({ id: PROPOSAL_ID });
    mockSetMilestones.mockResolvedValue([]);
    mockSetInstallments.mockResolvedValue([]);
    mockSetClauses.mockResolvedValue([]);
  });

  it('rejects when not signed in', async () => {
    mockRequireUser.mockRejectedValue(new Error('Unauthorized'));
    const result = await saveProposalDraftAction(VALID_INPUT);
    expect(result).toEqual({ success: false, error: 'You are not signed in.' });
  });

  it('rejects invalid input', async () => {
    const result = await saveProposalDraftAction({ ...VALID_INPUT, priceCents: -1 });
    expect(result).toEqual({ success: false, error: 'Invalid request.' });
  });

  it('returns the access guard error on denial', async () => {
    mockResolveAccess.mockResolvedValue({ ok: false, error: 'No access.' });
    const result = await saveProposalDraftAction(VALID_INPUT);
    expect(result).toEqual({ success: false, error: 'No access.' });
    expect(mockCreateDraft).not.toHaveBeenCalled();
  });

  it('refuses a viewer who does not hold delivery on the relationship', async () => {
    mockResolveAccess.mockResolvedValue({
      ok: true,
      ctx: { lens: 'client' },
      relationship: { id: 'rel', expertProfileId: 'expert-profile-1' },
    });
    mockHoldsDelivery.mockResolvedValue(false);
    const result = await saveProposalDraftAction(VALID_INPUT);
    expect(result).toEqual({ success: false, error: 'Only the expert can build a proposal.' });
    expect(mockCreateDraft).not.toHaveBeenCalled();
  });

  it('refuses an invited expert lens that does not hold delivery on the relationship', async () => {
    mockResolveAccess.mockResolvedValue({
      ok: true,
      ctx: { lens: 'expert', isInvitedExpert: true },
      relationship: { id: 'rel', expertProfileId: 'expert-profile-1' },
    });
    mockHoldsDelivery.mockResolvedValue(false);
    const result = await saveProposalDraftAction(VALID_INPUT);
    expect(result).toEqual({ success: false, error: 'Only the expert can build a proposal.' });
    expect(mockCreateDraft).not.toHaveBeenCalled();
  });

  it('creates a draft when none exists, then persists children', async () => {
    const result = await saveProposalDraftAction(VALID_INPUT);
    expect(result).toEqual({ success: true, proposalId: PROPOSAL_ID });
    expect(mockCreateDraft).toHaveBeenCalledWith(
      expect.objectContaining({
        relationshipId: REL_ID,
        overview: '<p>scope</p>',
        pricingMethod: 'fixed',
      })
    );
    expect(mockUpdateDraft).not.toHaveBeenCalled();
    expect(mockSetMilestones).toHaveBeenCalledWith({
      proposalId: PROPOSAL_ID,
      milestones: [
        {
          title: 'M1',
          descriptionHtml: '<p>d</p>',
          acceptanceCriteria: null,
          valueCents: 1000,
          estimatedMinutes: null,
        },
      ],
    });
    expect(mockSetInstallments).toHaveBeenCalledWith({
      proposalId: PROPOSAL_ID,
      installments: [{ label: 'Upfront', pct: 100 }],
    });
  });

  it('replaces the clauses with the normalised, blank-free set', async () => {
    const result = await saveProposalDraftAction({
      ...VALID_INPUT,
      clauses: [
        { kind: 'assumption', body: 'Client supplies a sandbox' },
        { kind: 'exclusion', body: 'a\nb ' },
        { kind: 'exclusion', body: '   ' },
        { kind: 'additional_term', body: 'Net 14' },
      ],
    });
    expect(result).toEqual({ success: true, proposalId: PROPOSAL_ID });
    expect(mockSetClauses).toHaveBeenCalledWith({
      proposalId: PROPOSAL_ID,
      clauses: [
        { kind: 'assumption', body: 'Client supplies a sandbox' },
        { kind: 'exclusion', body: 'a b' },
        { kind: 'additional_term', body: 'Net 14' },
      ],
    });
  });

  it('clears the clauses when an empty list is sent', async () => {
    await saveProposalDraftAction({ ...VALID_INPUT, clauses: [] });
    expect(mockSetClauses).toHaveBeenCalledWith({ proposalId: PROPOSAL_ID, clauses: [] });
  });

  it('leaves the stored clauses alone when the payload has none', async () => {
    const result = await saveProposalDraftAction(VALID_INPUT);
    expect(result).toEqual({ success: true, proposalId: PROPOSAL_ID });
    expect(mockSetClauses).not.toHaveBeenCalled();
  });

  it('refuses 21 items of one kind without writing anything', async () => {
    const clauses = Array.from({ length: 21 }, () => ({ kind: 'exclusion' as const, body: 'x' }));
    const result = await saveProposalDraftAction({ ...VALID_INPUT, clauses });
    expect(result).toEqual({ success: false, error: 'Invalid request.' });
    expect(mockCreateDraft).not.toHaveBeenCalled();
    expect(mockSetClauses).not.toHaveBeenCalled();
  });

  it('refuses a 501-character body without writing anything', async () => {
    const clauses = [{ kind: 'assumption' as const, body: 'x'.repeat(501) }];
    const result = await saveProposalDraftAction({ ...VALID_INPUT, clauses });
    expect(result).toEqual({ success: false, error: 'Invalid request.' });
    expect(mockSetClauses).not.toHaveBeenCalled();
  });

  it('updates the existing draft in place when one exists', async () => {
    mockFindCurrent.mockResolvedValue({ id: PROPOSAL_ID });
    const result = await saveProposalDraftAction(VALID_INPUT);
    expect(result).toEqual({ success: true, proposalId: PROPOSAL_ID });
    expect(mockUpdateDraft).toHaveBeenCalledWith(
      expect.objectContaining({ proposalId: PROPOSAL_ID, overview: '<p>scope</p>' })
    );
    expect(mockCreateDraft).not.toHaveBeenCalled();
  });

  it('passes cleared optional header fields through to updateDraft as null', async () => {
    mockFindCurrent.mockResolvedValue({ id: PROPOSAL_ID });
    const result = await saveProposalDraftAction({ ...VALID_INPUT, ...CLEARED_HEADER });
    expect(result).toEqual({ success: true, proposalId: PROPOSAL_ID });
    expect(mockUpdateDraft).toHaveBeenCalledWith(
      expect.objectContaining({ proposalId: PROPOSAL_ID, ...CLEARED_HEADER })
    );
  });

  it('passes null optional header fields through to createDraft', async () => {
    const result = await saveProposalDraftAction({ ...VALID_INPUT, ...CLEARED_HEADER });
    expect(result).toEqual({ success: true, proposalId: PROPOSAL_ID });
    expect(mockCreateDraft).toHaveBeenCalledWith(
      expect.objectContaining({ relationshipId: REL_ID, ...CLEARED_HEADER })
    );
  });

  it('recovers from a create race (23505) by adopting the concurrent draft via updateDraft', async () => {
    // First findCurrent (initial) → none; createDraft loses the race (23505);
    // second findCurrent (recovery) → the winner's draft; route to updateDraft.
    mockFindCurrent.mockResolvedValueOnce(undefined).mockResolvedValueOnce({ id: PROPOSAL_ID });
    const uniqueViolation = Object.assign(new Error('duplicate key'), { code: '23505' });
    mockCreateDraft.mockRejectedValue(uniqueViolation);

    const result = await saveProposalDraftAction(VALID_INPUT);

    expect(result).toEqual({ success: true, proposalId: PROPOSAL_ID });
    expect(mockCreateDraft).toHaveBeenCalledTimes(1);
    expect(mockFindCurrent).toHaveBeenCalledTimes(2);
    expect(mockUpdateDraft).toHaveBeenCalledWith(
      expect.objectContaining({ proposalId: PROPOSAL_ID, overview: '<p>scope</p>' })
    );
    // The race recovery is a normal success — no error surfaced.
    expect(log.error).not.toHaveBeenCalled();
  });

  it('surfaces generic copy when a 23505 recovery still finds no current draft', async () => {
    // Pathological: createDraft 23505 but the row is gone on re-fetch → rethrow.
    mockFindCurrent.mockResolvedValue(undefined);
    const uniqueViolation = Object.assign(new Error('duplicate key'), { code: '23505' });
    mockCreateDraft.mockRejectedValue(uniqueViolation);

    const result = await saveProposalDraftAction(VALID_INPUT);

    expect(result).toEqual({
      success: false,
      error: "Couldn't save your draft. Please try again.",
    });
    expect(log.error).toHaveBeenCalledWith('Failed to save proposal draft', expect.any(Object));
  });

  it('warns and returns stale copy when updateDraft hits a non-draft', async () => {
    mockFindCurrent.mockResolvedValue({ id: PROPOSAL_ID });
    mockUpdateDraft.mockRejectedValue(new ProposalNotDraftError('submitted'));
    const result = await saveProposalDraftAction(VALID_INPUT);
    expect(result).toEqual({ success: false, error: 'This proposal can no longer be edited.' });
    expect(log.warn).toHaveBeenCalledWith(
      'Proposal draft autosave rejected (no longer a draft)',
      expect.any(Object)
    );
  });

  it.each([
    ['milestones', mockSetMilestones],
    ['installments', mockSetInstallments],
    ['clauses', mockSetClauses],
  ])(
    'warns and returns stale copy when the %s write hits a submitted proposal',
    async (_label, setter) => {
      mockFindCurrent.mockResolvedValue({ id: PROPOSAL_ID });
      setter.mockRejectedValue(new ProposalNotDraftError('submitted'));

      const result = await saveProposalDraftAction({ ...VALID_INPUT, clauses: [] });

      expect(result).toEqual({ success: false, error: 'This proposal can no longer be edited.' });
      expect(log.warn).toHaveBeenCalledWith(
        'Proposal draft autosave rejected (no longer a draft)',
        expect.objectContaining({
          requestId: REQUEST_ID,
          relationshipId: REL_ID,
          status: 'submitted',
        })
      );
      expect(log.error).not.toHaveBeenCalled();
    }
  );

  it('does not write installments once the milestone write is refused', async () => {
    mockFindCurrent.mockResolvedValue({ id: PROPOSAL_ID });
    mockSetMilestones.mockRejectedValue(new ProposalNotDraftError('submitted'));

    await saveProposalDraftAction(VALID_INPUT);

    expect(mockSetInstallments).not.toHaveBeenCalled();
    expect(mockSetClauses).not.toHaveBeenCalled();
  });

  // ── The track ended under the autosave (BAL-540 fix round / Qodo #10) ─────────────
  // `createDraft` now refuses a declined relationship / closed request. The action must
  // treat that as expected-stale — WARN + the existing stale copy — not as a server fault.

  it.each([['relationship_declined' as const], ['request_closed' as const]])(
    'warns and returns stale copy when createDraft refuses (%s)',
    async (reason) => {
      mockCreateDraft.mockRejectedValue(new ProposalTrackNotOpenError(REL_ID, reason));

      const result = await saveProposalDraftAction(VALID_INPUT);

      expect(result).toEqual({ success: false, error: 'This proposal can no longer be edited.' });
      expect(log.warn).toHaveBeenCalledWith(
        'Proposal draft autosave rejected (track no longer open)',
        expect.objectContaining({ requestId: REQUEST_ID, relationshipId: REL_ID, reason })
      );
      // NOT an error — a refused write on a terminal track is the server being correct.
      expect(log.error).not.toHaveBeenCalled();
    }
  );

  it('maps an unexpected repo failure to generic copy and logs error', async () => {
    mockCreateDraft.mockRejectedValue(new Error('db down'));
    const result = await saveProposalDraftAction(VALID_INPUT);
    expect(result).toEqual({
      success: false,
      error: "Couldn't save your draft. Please try again.",
    });
    expect(log.error).toHaveBeenCalledWith('Failed to save proposal draft', expect.any(Object));
  });

  // ── fix round R1 — 55P03 on the per-request advisory lock's gate wait ─────────────
  // `createDraft` is THE named driving example for the lock-timeout fix: the un-rate-limited
  // autosave path queuing behind another writer's held lock.
  it('maps a Postgres lock timeout (55P03) to retryable copy and a WARN, not an error', async () => {
    mockCreateDraft.mockRejectedValue(
      Object.assign(new Error('canceling statement due to lock timeout'), { code: '55P03' })
    );
    const result = await saveProposalDraftAction(VALID_INPUT);
    expect(result).toEqual({
      success: false,
      error: 'Something ran at the same moment — please try again.',
    });
    expect(log.warn).toHaveBeenCalledWith(
      'Proposal draft autosave aborted by lock contention — retryable',
      expect.objectContaining({ requestId: REQUEST_ID, relationshipId: REL_ID, userId: USER.id })
    );
    expect(log.error).not.toHaveBeenCalled();
  });
});
