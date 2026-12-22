import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('server-only', () => ({}));

const mockFindByIdWithRelations = vi.fn();
const mockEnsureForContext = vi.fn();
const mockFindByContext = vi.fn();
const mockResolveClientRecipient = vi.fn();
vi.mock('@balo/db', () => ({
  clientPartyRecipientsRepository: {
    resolveRequestClientRecipient: (...args: unknown[]) => mockResolveClientRecipient(...args),
  },
  projectRequestsRepository: {
    findByIdWithRelations: (...args: unknown[]) => mockFindByIdWithRelations(...args),
  },
  conversationsRepository: {
    ensureForContext: (...args: unknown[]) => mockEnsureForContext(...args),
    findByContext: (...args: unknown[]) => mockFindByContext(...args),
  },
}));

const { mockHolds, mockLoadDelivery } = vi.hoisted(() => ({
  mockHolds: vi.fn(),
  mockLoadDelivery: vi.fn(),
}));
vi.mock('./relationship-delivery', () => ({ holdsRelationshipDelivery: mockHolds }));
vi.mock('./request-delivery', () => ({ loadRequestDelivery: mockLoadDelivery }));

import { readConversationAccess, resolveConversationAccess } from './resolve-conversation-access';
import { log } from '@/lib/logging';
import type { SessionUser } from '@/lib/auth/session';

const REQUEST_ID = 'a0000000-0000-4000-8000-000000000001';
const REL_ID = 'b0000000-0000-4000-8000-000000000002';
const OTHER_REL_ID = 'b0000000-0000-4000-8000-000000000099';
const EXPERT_PROFILE_ID = 'c0000000-0000-4000-8000-000000000003';
const CLIENT_USER_ID = 'user-client';
const CONVERSATION_ID = 'd0000000-0000-4000-8000-000000000004';
const DENIED = 'You do not have access to this conversation.';

function relationship(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: REL_ID,
    expertProfileId: EXPERT_PROFILE_ID,
    status: 'eoi_submitted',
    invitedAt: new Date(),
    updatedAt: new Date(),
    expertProfile: {
      id: EXPERT_PROFILE_ID,
      user: { id: 'user-expert', firstName: 'Priya', lastName: 'Nair' },
    },
    expressionsOfInterest: [],
    conversationMessages: [],
    ...overrides,
  };
}

function requestGraph(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: REQUEST_ID,
    companyId: 'company-1',
    createdByUserId: CLIENT_USER_ID,
    status: 'eoi_submitted',
    title: 'CPQ implementation',
    relationships: [relationship()],
    ...overrides,
  };
}

function user(overrides: Partial<SessionUser> = {}): SessionUser {
  return {
    id: CLIENT_USER_ID,
    email: 'dana@example.com',
    firstName: 'Dana',
    lastName: 'Whitfield',
    avatarUrl: null,
    activeMode: 'client',
    onboardingCompleted: true,
    platformRole: 'user',
    companyId: 'company-1',
    companyName: 'Northwind',
    companyRole: 'owner',
    ...overrides,
  };
}

const EXPERT_USER = user({
  id: 'user-expert',
  companyId: 'company-expert',
  expertProfileId: EXPERT_PROFILE_ID,
});

describe('resolveConversationAccess', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockResolveClientRecipient.mockResolvedValue({ userId: CLIENT_USER_ID, via: 'creator' });
    mockFindByIdWithRelations.mockResolvedValue(requestGraph());
    mockEnsureForContext.mockResolvedValue({
      conversation: { id: CONVERSATION_ID },
      created: false,
    });
    mockFindByContext.mockResolvedValue({ id: CONVERSATION_ID });
    mockHolds.mockReset();
    mockHolds.mockResolvedValue(false);
  });

  it('denies when the request does not exist (generic copy)', async () => {
    mockFindByIdWithRelations.mockResolvedValue(undefined);
    const result = await resolveConversationAccess(user(), REQUEST_ID, REL_ID);
    expect(result).toEqual({ ok: false, error: DENIED });
    expect(log.warn).toHaveBeenCalledWith('Conversation access denied', expect.any(Object));
  });

  it('denies an admin (observer, no chat)', async () => {
    const result = await resolveConversationAccess(
      user({ platformRole: 'admin', companyId: 'other-co' }),
      REQUEST_ID,
      REL_ID
    );
    expect(result.ok).toBe(false);
  });

  it('denies a stranger (no lens)', async () => {
    const result = await resolveConversationAccess(
      user({ companyId: 'unrelated-co' }),
      REQUEST_ID,
      REL_ID
    );
    expect(result.ok).toBe(false);
  });

  it('denies an expert claiming a FOREIGN relationship id', async () => {
    mockFindByIdWithRelations.mockResolvedValue(
      requestGraph({
        relationships: [
          relationship(),
          relationship({ id: OTHER_REL_ID, expertProfileId: 'exp-other' }),
        ],
      })
    );
    const result = await resolveConversationAccess(EXPERT_USER, REQUEST_ID, OTHER_REL_ID);
    expect(result).toEqual({ ok: false, error: DENIED });
  });

  it('denies a client claiming a relationship id not on this request', async () => {
    const result = await resolveConversationAccess(user(), REQUEST_ID, OTHER_REL_ID);
    expect(result).toEqual({ ok: false, error: DENIED });
  });

  it('denies an `invited` (not yet open) relationship for both lenses', async () => {
    mockFindByIdWithRelations.mockResolvedValue(
      requestGraph({ relationships: [relationship({ status: 'invited' })] })
    );
    const asClient = await resolveConversationAccess(user(), REQUEST_ID, REL_ID);
    expect(asClient.ok).toBe(false);
    // An invited expert resolves to the expert lens, but the thread isn't open.
    const asExpert = await resolveConversationAccess(EXPERT_USER, REQUEST_ID, REL_ID);
    expect(asExpert.ok).toBe(false);
  });

  it('denies a `declined` relationship', async () => {
    mockFindByIdWithRelations.mockResolvedValue(
      requestGraph({ relationships: [relationship({ status: 'declined' })] })
    );
    const result = await resolveConversationAccess(user(), REQUEST_ID, REL_ID);
    expect(result.ok).toBe(false);
  });

  it('denies a declined EXPERT (the lens resolver excludes their relationship → no lens)', async () => {
    // A declined relationship no longer grants the expert lens (BAL-276), so the
    // expert resolves to a non-participant and is denied — distinct from the
    // client-lens declined case above.
    mockFindByIdWithRelations.mockResolvedValue(
      requestGraph({ relationships: [relationship({ status: 'declined' })] })
    );
    const result = await resolveConversationAccess(EXPERT_USER, REQUEST_ID, REL_ID);
    expect(result).toEqual({ ok: false, error: DENIED });
  });

  describe('agency administrator arm', () => {
    const AGENCY_ADMIN = user({ id: 'user-agency-admin', companyId: 'company-other' });

    beforeEach(() => {
      mockHolds.mockResolvedValue(true);
    });

    it('admits the arm context on its own relationship, with the client as recipient', async () => {
      const result = await resolveConversationAccess(AGENCY_ADMIN, REQUEST_ID, REL_ID);
      expect(result.ok).toBe(true);
      if (result.ok) {
        expect(result.ctx).toMatchObject({
          lens: 'expert',
          isInvitedExpert: false,
          relationshipId: REL_ID,
        });
        expect(result.recipient).toEqual({ role: 'client', userId: CLIENT_USER_ID });
      }
    });

    describe('with two teammates on the request', () => {
      beforeEach(() => {
        mockFindByIdWithRelations.mockResolvedValue(
          requestGraph({
            relationships: [
              relationship({ invitedAt: new Date(1000) }),
              relationship({
                id: OTHER_REL_ID,
                expertProfileId: 'exp-other',
                invitedAt: new Date(2000),
              }),
            ],
          })
        );
      });

      it('forwards the claimed relationship id to the lens, evaluating only that relationship', async () => {
        await resolveConversationAccess(AGENCY_ADMIN, REQUEST_ID, OTHER_REL_ID);
        expect(mockHolds).toHaveBeenCalledTimes(1);
        expect(mockHolds).toHaveBeenCalledWith(
          expect.objectContaining({ id: 'user-agency-admin' }),
          expect.objectContaining({ id: OTHER_REL_ID })
        );
      });

      it("admits the second teammate's relationship when the viewer holds it", async () => {
        mockHolds.mockImplementation(
          async (_user: unknown, rel: { id: string }) => rel.id === OTHER_REL_ID
        );
        const result = await resolveConversationAccess(AGENCY_ADMIN, REQUEST_ID, OTHER_REL_ID);
        expect(result.ok).toBe(true);
        if (result.ok) {
          expect(result.ctx.relationshipId).toBe(OTHER_REL_ID);
          expect(result.relationship.id).toBe(OTHER_REL_ID);
        }
      });

      it("denies the second teammate's relationship when the viewer holds only the first", async () => {
        mockHolds.mockImplementation(
          async (_user: unknown, rel: { id: string }) => rel.id === REL_ID
        );
        const result = await resolveConversationAccess(AGENCY_ADMIN, REQUEST_ID, OTHER_REL_ID);
        expect(result).toEqual({ ok: false, error: DENIED });
      });
    });

    it('denies a viewer who holds no delivery', async () => {
      mockHolds.mockResolvedValue(false);
      const result = await resolveConversationAccess(AGENCY_ADMIN, REQUEST_ID, REL_ID);
      expect(result).toEqual({ ok: false, error: DENIED });
    });
  });

  it('client sender → expert recipient (expertProfileId)', async () => {
    const result = await resolveConversationAccess(user(), REQUEST_ID, REL_ID);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.ctx.lens).toBe('client');
      expect(result.recipient).toEqual({ role: 'expert', expertProfileId: EXPERT_PROFILE_ID });
      expect(result.relationship.id).toBe(REL_ID);
    }
  });

  describe('client sender on a kicked-off request (BAL-702)', () => {
    const NEW_EXPERT_PROFILE_ID = 'c0000000-0000-4000-8000-000000000077';
    const kickedOff = (status = 'accepted'): Record<string, unknown> =>
      requestGraph({ status: 'kickoff_approved', relationships: [relationship({ status })] });

    beforeEach(() => {
      mockFindByIdWithRelations.mockResolvedValue(kickedOff());
    });

    it("addresses the engagement's current expert on the won relationship", async () => {
      mockLoadDelivery.mockResolvedValue({
        id: 'eng-1',
        expertProfileId: NEW_EXPERT_PROFILE_ID,
        wonRelationshipId: REL_ID,
      });
      const result = await resolveConversationAccess(user(), REQUEST_ID, REL_ID);
      expect(result.ok && result.recipient).toEqual({
        role: 'expert',
        expertProfileId: NEW_EXPERT_PROFILE_ID,
      });
    });

    it('addresses the relationship expert on a relationship that is not the won one', async () => {
      mockLoadDelivery.mockResolvedValue({
        id: 'eng-1',
        expertProfileId: NEW_EXPERT_PROFILE_ID,
        wonRelationshipId: OTHER_REL_ID,
      });
      const result = await resolveConversationAccess(user(), REQUEST_ID, REL_ID);
      expect(result.ok && result.recipient).toEqual({
        role: 'expert',
        expertProfileId: EXPERT_PROFILE_ID,
      });
    });

    it('addresses the relationship expert when no engagement exists', async () => {
      mockLoadDelivery.mockResolvedValue(undefined);
      const result = await resolveConversationAccess(user(), REQUEST_ID, REL_ID);
      expect(result.ok && result.recipient).toEqual({
        role: 'expert',
        expertProfileId: EXPERT_PROFILE_ID,
      });
    });

    it('reads no engagement before kickoff', async () => {
      mockFindByIdWithRelations.mockResolvedValue(requestGraph());
      await resolveConversationAccess(user(), REQUEST_ID, REL_ID);
      expect(mockLoadDelivery).not.toHaveBeenCalled();
    });
  });

  it('expert sender → client recipient (request owner user id)', async () => {
    const result = await resolveConversationAccess(EXPERT_USER, REQUEST_ID, REL_ID);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.ctx.lens).toBe('expert');
      expect(result.recipient).toEqual({ role: 'client', userId: CLIENT_USER_ID });
    }
  });

  it('expert sender → the resolved client contact, resolved against the request company', async () => {
    mockResolveClientRecipient.mockResolvedValue({ userId: 'user-claimed-owner', via: 'owner' });
    const result = await resolveConversationAccess(EXPERT_USER, REQUEST_ID, REL_ID);
    expect(result.ok && result.recipient).toEqual({ role: 'client', userId: 'user-claimed-owner' });
    expect(mockResolveClientRecipient).toHaveBeenCalledWith({
      companyId: 'company-1',
      createdByUserId: CLIENT_USER_ID,
    });
  });

  it('expert sender with no resolvable client contact falls back to the creator', async () => {
    mockResolveClientRecipient.mockResolvedValue(null);
    const result = await resolveConversationAccess(EXPERT_USER, REQUEST_ID, REL_ID);
    expect(result.ok && result.recipient).toEqual({ role: 'client', userId: CLIENT_USER_ID });
  });

  it('client sender never resolves a client contact', async () => {
    await resolveConversationAccess(user(), REQUEST_ID, REL_ID);
    expect(mockResolveClientRecipient).not.toHaveBeenCalled();
  });

  // ── BAL-424: the conversation seam ────────────────────────────────────
  describe('conversationId (BAL-424)', () => {
    it('returns the relationship-anchored conversation id on the ok path', async () => {
      const result = await resolveConversationAccess(user(), REQUEST_ID, REL_ID);
      expect(result.ok).toBe(true);
      if (result.ok) {
        expect(result.conversationId).toBe(CONVERSATION_ID);
      }
      expect(mockEnsureForContext).toHaveBeenCalledWith({
        contextType: 'relationship',
        contextId: REL_ID,
      });
    });

    /**
     * ⚠ THE ORDERING RULE. `ensureForContext` WRITES. If it ran before the lens/status
     * guards, an unauthenticated or non-participant caller could make this function mint a
     * row for any relationship id they guessed — and the denial would then differ
     * observably from a genuine miss.
     */
    it.each([
      ['a missing request', undefined, () => user(), REL_ID],
      [
        'an admin observer',
        requestGraph(),
        () => user({ platformRole: 'admin', companyId: 'x' }),
        REL_ID,
      ],
      ['a stranger', requestGraph(), () => user({ companyId: 'unrelated-co' }), REL_ID],
      ['a foreign relationship claim', requestGraph(), () => user(), OTHER_REL_ID],
      [
        'a thread that is not open',
        requestGraph({ relationships: [relationship({ status: 'invited' })] }),
        () => user(),
        REL_ID,
      ],
    ])('never touches the conversation seam for %s', async (_label, graph, actor, relId) => {
      mockFindByIdWithRelations.mockResolvedValue(graph);
      const result = await resolveConversationAccess(actor(), REQUEST_ID, relId);
      expect(result.ok).toBe(false);
      expect(result).not.toHaveProperty('conversationId');
      expect(mockEnsureForContext).not.toHaveBeenCalled();
    });

    /** The denial log must not confirm a thread's existence either. */
    it('logs no conversationId on a denial', async () => {
      mockFindByIdWithRelations.mockResolvedValue(undefined);
      await resolveConversationAccess(user(), REQUEST_ID, REL_ID);
      expect(log.warn).toHaveBeenCalledWith(
        'Conversation access denied',
        expect.not.objectContaining({ conversationId: expect.anything() })
      );
    });
  });
});

/**
 * BAL-424 — the READ-ONLY sibling. `fetch-thread.ts` (and, until BAL-431 (OSD-2) retired it,
 * `get-conversation-file-download.ts`)
 * authenticate with bare `requireUser()` and sit on `READ_ONLY_ALLOWLIST`; once
 * `resolveConversationAccess` began get-or-creating, using it there would have made them
 * TRANSITIVE writers reachable by an un-onboarded member — invisibly, because the invariant
 * test reads the action's own source.
 */
describe('readConversationAccess', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockResolveClientRecipient.mockResolvedValue({ userId: CLIENT_USER_ID, via: 'creator' });
    mockFindByIdWithRelations.mockResolvedValue(requestGraph());
    mockFindByContext.mockResolvedValue({ id: CONVERSATION_ID });
    mockEnsureForContext.mockResolvedValue({
      conversation: { id: CONVERSATION_ID },
      created: false,
    });
  });

  it('returns the conversation id without ever writing', async () => {
    const result = await readConversationAccess(user(), REQUEST_ID, REL_ID);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.conversationId).toBe(CONVERSATION_ID);
    }
    expect(mockFindByContext).toHaveBeenCalledWith({
      contextType: 'relationship',
      contextId: REL_ID,
    });
    expect(mockEnsureForContext).not.toHaveBeenCalled();
  });

  it('reports undefined rather than provisioning when no thread exists yet', async () => {
    mockFindByContext.mockResolvedValue(undefined);
    const result = await readConversationAccess(user(), REQUEST_ID, REL_ID);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.conversationId).toBeUndefined();
    }
    expect(mockEnsureForContext).not.toHaveBeenCalled();
  });

  it('runs the SAME authorization as the writing variant — denials match literal for literal', async () => {
    mockFindByIdWithRelations.mockResolvedValue(
      requestGraph({ relationships: [relationship({ status: 'invited' })] })
    );
    const read = await readConversationAccess(user(), REQUEST_ID, REL_ID);
    const write = await resolveConversationAccess(user(), REQUEST_ID, REL_ID);
    expect(read).toEqual({ ok: false, error: DENIED });
    expect(write).toEqual({ ok: false, error: DENIED });
    // Neither touches the seam on a denial.
    expect(mockFindByContext).not.toHaveBeenCalled();
    expect(mockEnsureForContext).not.toHaveBeenCalled();
  });

  it('denies an expert claiming a FOREIGN relationship id, exactly as the writer does', async () => {
    const result = await readConversationAccess(EXPERT_USER, REQUEST_ID, OTHER_REL_ID);
    expect(result).toEqual({ ok: false, error: DENIED });
    expect(mockFindByContext).not.toHaveBeenCalled();
  });
});

/**
 * BAL-616 — a closed request keeps its conversation for reading. `'live'` (the default) refuses
 * every thread on it; `'records'` admits only the threads that were open when the close landed.
 */
describe('closed request admission', () => {
  const OPENED_AT = new Date('2026-10-01T00:00:00Z');
  const closedGraph = (relationshipOverrides: Record<string, unknown> = {}) =>
    requestGraph({
      status: 'closed',
      relationships: [
        relationship({
          status: 'declined',
          declineReason: 'request_closed',
          openedAt: OPENED_AT,
          ...relationshipOverrides,
        }),
      ],
    });

  beforeEach(() => {
    vi.clearAllMocks();
    mockFindByIdWithRelations.mockResolvedValue(closedGraph());
    mockFindByContext.mockResolvedValue({ id: CONVERSATION_ID });
    mockEnsureForContext.mockResolvedValue({
      conversation: { id: CONVERSATION_ID },
      created: false,
    });
  });

  it('refuses the writing resolver by default, without ensuring a thread', async () => {
    const result = await resolveConversationAccess(user(), REQUEST_ID, REL_ID);
    expect(result).toEqual({ ok: false, error: DENIED });
    expect(mockEnsureForContext).not.toHaveBeenCalled();
  });

  it('refuses the reading resolver by default (typing rides it)', async () => {
    const result = await readConversationAccess(user(), REQUEST_ID, REL_ID);
    expect(result).toEqual({ ok: false, error: DENIED });
    expect(mockFindByContext).not.toHaveBeenCalled();
  });

  it('refuses an accepted relationship on a closed request, whatever the cascade did', async () => {
    mockFindByIdWithRelations.mockResolvedValue(
      closedGraph({ status: 'accepted', declineReason: null })
    );
    const result = await resolveConversationAccess(user(), REQUEST_ID, REL_ID);
    expect(result).toEqual({ ok: false, error: DENIED });
    const read = await readConversationAccess(user(), REQUEST_ID, REL_ID);
    expect(read).toEqual({ ok: false, error: DENIED });
  });

  it("admits a thread that was open at the close under 'records' (read)", async () => {
    const result = await readConversationAccess(user(), REQUEST_ID, REL_ID, 'records');
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.conversationId).toBe(CONVERSATION_ID);
  });

  it("admits a thread that was open at the close under 'records' (read watermark) WITHOUT creating", async () => {
    const result = await resolveConversationAccess(user(), REQUEST_ID, REL_ID, 'records');
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.conversationId).toBe(CONVERSATION_ID);
    expect(mockFindByContext).toHaveBeenCalledTimes(1);
    expect(mockEnsureForContext).not.toHaveBeenCalled();
  });

  it("'records' on a closed request with no conversation row resolves empty and never creates", async () => {
    mockFindByContext.mockResolvedValue(undefined);
    const result = await resolveConversationAccess(user(), REQUEST_ID, REL_ID, 'records');
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.conversationId).toBeUndefined();
    expect(mockEnsureForContext).not.toHaveBeenCalled();
  });

  it("'records' on a LIVE request still get-or-creates, exactly as 'live' does", async () => {
    mockFindByIdWithRelations.mockResolvedValue(requestGraph());
    const result = await resolveConversationAccess(user(), REQUEST_ID, REL_ID, 'records');
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.conversationId).toBe(CONVERSATION_ID);
    expect(mockEnsureForContext).toHaveBeenCalledTimes(1);
    expect(mockFindByContext).not.toHaveBeenCalled();
  });

  it("still refuses a track declined before the close, or never opened, under 'records'", async () => {
    mockFindByIdWithRelations.mockResolvedValue(closedGraph({ declineReason: 'client_declined' }));
    expect(await readConversationAccess(user(), REQUEST_ID, REL_ID, 'records')).toEqual({
      ok: false,
      error: DENIED,
    });
    mockFindByIdWithRelations.mockResolvedValue(closedGraph({ openedAt: null }));
    expect(await readConversationAccess(user(), REQUEST_ID, REL_ID, 'records')).toEqual({
      ok: false,
      error: DENIED,
    });
  });

  it("'records' on a live request admits exactly what 'live' admits", async () => {
    mockFindByIdWithRelations.mockResolvedValue(
      requestGraph({
        relationships: [relationship({ status: 'declined', declineReason: 'request_closed' })],
      })
    );
    expect(await readConversationAccess(user(), REQUEST_ID, REL_ID, 'records')).toEqual({
      ok: false,
      error: DENIED,
    });
  });
});
