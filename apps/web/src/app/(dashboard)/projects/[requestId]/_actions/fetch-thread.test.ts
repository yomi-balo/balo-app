import { describe, it, expect, vi, beforeEach } from 'vitest';

const REQUEST_ID = 'a0000000-0000-4000-8000-000000000001';
const REL_ID = 'b0000000-0000-4000-8000-000000000002';
const CONVERSATION_ID = 'd0000000-0000-4000-8000-000000000004';
const MSG_ID = 'd0000000-0000-4000-8000-000000000004';

vi.mock('server-only', () => ({}));

const mockListMessagesPage = vi.fn();
const mockListFiles = vi.fn();
const mockResolveClientRecipient = vi.fn();
const mockFindUserById = vi.fn();
vi.mock('@balo/db', () => ({
  clientPartyRecipientsRepository: {
    resolveRequestClientRecipient: (...args: unknown[]) => mockResolveClientRecipient(...args),
  },
  usersRepository: { findById: (...args: unknown[]) => mockFindUserById(...args) },
  conversationsRepository: {
    listMessagesPage: (...args: unknown[]) => mockListMessagesPage(...args),
    listFiles: (...args: unknown[]) => mockListFiles(...args),
  },
  expertsRepository: {
    findProfileById: vi.fn(),
  },
}));

const mockRequireUser = vi.fn();
vi.mock('@/lib/auth/session', () => ({
  requireUser: () => mockRequireUser(),
}));

const mockResolveAccess = vi.fn();
const mockHandedOverAccess = vi.fn();
vi.mock('@/lib/project-request/resolve-handed-over-thread-access', () => ({
  readHandedOverThreadAccess: (...args: unknown[]) => mockHandedOverAccess(...args),
}));
vi.mock('@/lib/project-request/resolve-conversation-access', () => ({
  // BAL-424: this action is on `READ_ONLY_ALLOWLIST`, so it must use the READ-ONLY
  // sibling (findByContext) — never `resolveConversationAccess`, which get-or-CREATES.
  readConversationAccess: (...args: unknown[]) => mockResolveAccess(...args),
}));

vi.mock('@/lib/realtime/ably-server', () => ({
  isRealtimeConfigured: () => false,
}));

const mockAttachCards = vi.fn();
vi.mock('@/lib/request-files/thread-file-cards', () => ({
  attachRequestFileCards: (...args: unknown[]) => mockAttachCards(...args),
}));

import { fetchThreadAction } from './fetch-thread';
import { log } from '@/lib/logging';

const USER = { id: 'user-client' };

const ACCESS_OK = {
  ok: true,
  conversationId: CONVERSATION_ID,
  ctx: { lens: 'client' },
  request: {
    id: REQUEST_ID,
    companyId: 'company-1',
    createdByUserId: 'user-client',
    createdByUser: { id: 'user-client', firstName: 'Dana', lastName: 'Whitfield' },
  },
  relationship: {
    id: REL_ID,
    expertProfileId: 'exp-1',
    expertProfile: {
      id: 'exp-1',
      user: { id: 'user-expert', firstName: 'Priya', lastName: 'Nair' },
    },
  },
  recipient: { role: 'expert', expertProfileId: 'exp-1' },
};

function messageRow(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: MSG_ID,
    conversationId: CONVERSATION_ID,
    senderUserId: 'user-expert',
    body: '<p>hello</p>',
    createdAt: new Date('2026-06-09T10:00:00Z'),
    updatedAt: new Date('2026-06-09T10:00:00Z'),
    deletedAt: null,
    senderFirstName: 'Priya',
    senderLastName: 'Nair',
    ...overrides,
  };
}

describe('fetchThreadAction', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockRequireUser.mockResolvedValue(USER);
    mockResolveAccess.mockResolvedValue(ACCESS_OK);
    mockHandedOverAccess.mockResolvedValue({ ok: false, error: 'No access.' });
    mockListMessagesPage.mockResolvedValue({ messages: [messageRow()], hasEarlier: false });
    mockListFiles.mockResolvedValue([]);
    mockResolveClientRecipient.mockResolvedValue({ userId: 'user-client', via: 'creator' });
    mockAttachCards.mockImplementation(async (_user: unknown, _requestId: unknown, rows: unknown) =>
      (rows as Array<Record<string, unknown>>).map((row) => ({
        id: row.id,
        conversationId: row.conversationId,
        bodyHtml: row.body,
        senderUserId: row.senderUserId,
        senderName: 'Priya Nair',
        createdAtIso: (row.createdAt as Date).toISOString(),
      }))
    );
  });

  it('rejects when not signed in', async () => {
    mockRequireUser.mockRejectedValue(new Error('Unauthorized'));
    const result = await fetchThreadAction({
      requestId: REQUEST_ID,
      relationshipId: REL_ID,
      includeFiles: false,
    });
    expect(result).toEqual({ success: false, error: 'You are not signed in.' });
  });

  it('rejects an invalid cursor', async () => {
    const result = await fetchThreadAction({
      requestId: REQUEST_ID,
      relationshipId: REL_ID,
      before: { createdAtIso: 'not-a-date', id: MSG_ID },
      includeFiles: false,
    });
    expect(result).toEqual({ success: false, error: 'Invalid request.' });
  });

  describe('a handed-over thread (BAL-702)', () => {
    const HANDED_OVER_ACCESS = {
      ok: true,
      conversationId: CONVERSATION_ID,
      request: ACCESS_OK.request,
      expert: { userId: 'user-former', name: 'Sam Okafor' },
    };
    const input = { requestId: REQUEST_ID, relationshipId: REL_ID, includeFiles: true };

    beforeEach(() => {
      mockResolveAccess.mockResolvedValue({ ok: false, error: 'No access.' });
      mockHandedOverAccess.mockResolvedValue(HANDED_OVER_ACCESS);
    });

    it('reads the client’s earlier thread when the live gate denies it', async () => {
      mockListFiles.mockResolvedValue([
        {
          id: 'file-1',
          fileName: 'scope.pdf',
          contentType: 'application/pdf',
          sizeBytes: 10,
          uploadedByUserId: 'user-former',
          createdAt: new Date('2026-06-09T10:00:00Z'),
        },
      ]);

      const result = await fetchThreadAction(input);

      expect(mockHandedOverAccess).toHaveBeenCalledWith(USER, REQUEST_ID, REL_ID);
      expect(result).toMatchObject({ success: true, hasEarlier: false });
      expect(mockListMessagesPage).toHaveBeenCalledWith(
        expect.objectContaining({ conversationId: CONVERSATION_ID, scope: { kind: 'full' } })
      );
      expect(result).toMatchObject({
        files: [expect.objectContaining({ id: 'file-1', uploadedByName: 'Sam Okafor' })],
      });
    });

    it('answers an unprovisioned thread as empty', async () => {
      mockHandedOverAccess.mockResolvedValue({ ...HANDED_OVER_ACCESS, conversationId: undefined });

      expect(await fetchThreadAction(input)).toEqual({
        success: true,
        messages: [],
        hasEarlier: false,
        files: [],
      });
      expect(mockListMessagesPage).not.toHaveBeenCalled();
    });

    it('keeps the live gate’s denial copy when neither gate admits the viewer', async () => {
      mockHandedOverAccess.mockResolvedValue({ ok: false, error: 'Different copy.' });

      expect(await fetchThreadAction(input)).toEqual({ success: false, error: 'No access.' });
      expect(mockListMessagesPage).not.toHaveBeenCalled();
    });
  });

  it('returns the access guard error on denial', async () => {
    mockResolveAccess.mockResolvedValue({ ok: false, error: 'No access.' });
    const result = await fetchThreadAction({
      requestId: REQUEST_ID,
      relationshipId: REL_ID,
      includeFiles: true,
    });
    expect(result).toEqual({ success: false, error: 'No access.' });
    expect(mockListMessagesPage).not.toHaveBeenCalled();
  });

  it("reads under the 'records' admission so a closed request's history loads", async () => {
    await fetchThreadAction({
      requestId: REQUEST_ID,
      relationshipId: REL_ID,
      includeFiles: false,
    });
    expect(mockResolveAccess).toHaveBeenCalledWith(USER, REQUEST_ID, REL_ID, 'records');
  });

  it('returns mapped messages without files when includeFiles is false', async () => {
    const result = await fetchThreadAction({
      requestId: REQUEST_ID,
      relationshipId: REL_ID,
      includeFiles: false,
    });
    expect(result).toEqual({
      success: true,
      messages: [
        expect.objectContaining({ id: MSG_ID, bodyHtml: '<p>hello</p>', senderName: 'Priya Nair' }),
      ],
      hasEarlier: false,
    });
    expect(mockListFiles).not.toHaveBeenCalled();
  });

  it('parses the keyset cursor into a Date for the repo', async () => {
    await fetchThreadAction({
      requestId: REQUEST_ID,
      relationshipId: REL_ID,
      before: { createdAtIso: '2026-06-09T10:00:00.000Z', id: MSG_ID },
      includeFiles: false,
    });
    expect(mockListMessagesPage).toHaveBeenCalledWith({
      conversationId: CONVERSATION_ID,
      // ⚠ BAL-424: `scope` is REQUIRED and STATED. Both parties read the whole thread;
      // `{ kind: 'meeting' }` is the guest scope and must never be reached by defaulting.
      scope: { kind: 'full' },
      before: { createdAt: new Date('2026-06-09T10:00:00.000Z'), id: MSG_ID },
      limit: 30,
      includeRequestFileShares: true,
    });
  });

  it('opts in to share cards and resolves them per viewer through attachRequestFileCards', async () => {
    const rows = [messageRow({ requestSharedFileId: 'f0000000-0000-4000-8000-000000000009' })];
    mockListMessagesPage.mockResolvedValue({ messages: rows, hasEarlier: false });
    const card = { kind: 'expert', file: { id: 'f' } };
    mockAttachCards.mockResolvedValue([{ id: MSG_ID, requestSharedFile: card }]);

    const result = await fetchThreadAction({
      requestId: REQUEST_ID,
      relationshipId: REL_ID,
      includeFiles: false,
    });

    expect(mockListMessagesPage).toHaveBeenCalledWith(
      expect.objectContaining({ includeRequestFileShares: true })
    );
    expect(mockAttachCards).toHaveBeenCalledWith(USER, REQUEST_ID, rows);
    expect(result).toMatchObject({
      success: true,
      messages: [{ id: MSG_ID, requestSharedFile: card }],
    });
  });

  it('answers with the generic error when card resolution throws', async () => {
    mockAttachCards.mockRejectedValue(new Error('boom'));
    const result = await fetchThreadAction({
      requestId: REQUEST_ID,
      relationshipId: REL_ID,
      includeFiles: false,
    });
    expect(result).toEqual({
      success: false,
      error: 'Could not load this conversation. Please try again.',
    });
  });

  it('returns files newest-first with uploader attribution when includeFiles is true', async () => {
    mockListFiles.mockResolvedValue([
      {
        id: 'f-old',
        conversationId: CONVERSATION_ID,
        uploadedByUserId: 'user-client',
        r2Key: 'k1',
        fileName: 'old.pdf',
        contentType: 'application/pdf',
        sizeBytes: 100,
        createdAt: new Date('2026-06-07T00:00:00Z'),
        updatedAt: new Date('2026-06-07T00:00:00Z'),
        deletedAt: null,
      },
      {
        id: 'f-new',
        conversationId: CONVERSATION_ID,
        uploadedByUserId: 'user-expert',
        r2Key: 'k2',
        fileName: 'new.pdf',
        contentType: 'application/pdf',
        sizeBytes: 200,
        createdAt: new Date('2026-06-08T00:00:00Z'),
        updatedAt: new Date('2026-06-08T00:00:00Z'),
        deletedAt: null,
      },
    ]);
    const result = await fetchThreadAction({
      requestId: REQUEST_ID,
      relationshipId: REL_ID,
      includeFiles: true,
    });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.files?.map((f) => f.id)).toEqual(['f-new', 'f-old']);
      expect(result.files?.[0]?.uploadedByName).toBe('Priya Nair');
      expect(result.files?.[1]?.uploadedByName).toBe('Dana Whitfield');
    }
    // BAL-424: files are read on the CONVERSATION, with the scope stated explicitly.
    expect(mockListFiles).toHaveBeenCalledWith(CONVERSATION_ID, { kind: 'full' });
  });

  it('attributes a claimed owner’s upload to the owner, not the staff creator', async () => {
    mockResolveClientRecipient.mockResolvedValue({ userId: 'user-owner', via: 'owner' });
    mockFindUserById.mockResolvedValue({ id: 'user-owner', firstName: 'Sam', lastName: 'Okafor' });
    mockListFiles.mockResolvedValue([
      {
        id: 'f-1',
        conversationId: CONVERSATION_ID,
        uploadedByUserId: 'user-owner',
        r2Key: 'k1',
        fileName: 'brief.pdf',
        contentType: 'application/pdf',
        sizeBytes: 100,
        createdAt: new Date('2026-06-07T00:00:00Z'),
        updatedAt: new Date('2026-06-07T00:00:00Z'),
        deletedAt: null,
      },
    ]);
    const result = await fetchThreadAction({
      requestId: REQUEST_ID,
      relationshipId: REL_ID,
      includeFiles: true,
    });
    expect(result.success && result.files?.[0]?.uploadedByName).toBe('Sam Okafor');
    expect(mockResolveClientRecipient).toHaveBeenCalledWith({
      companyId: 'company-1',
      createdByUserId: 'user-client',
    });
  });

  it('reads no recipient when files are not requested', async () => {
    await fetchThreadAction({ requestId: REQUEST_ID, relationshipId: REL_ID, includeFiles: false });
    expect(mockResolveClientRecipient).not.toHaveBeenCalled();
  });

  /**
   * BAL-424 — a relationship whose thread was never provisioned reads as EMPTY, not as an
   * error, and above all is NOT provisioned on the way past: this action authenticates with
   * bare `requireUser()` and must never write.
   */
  it('returns an empty thread (and touches no repo) when no conversation exists yet', async () => {
    mockResolveAccess.mockResolvedValue({ ...ACCESS_OK, conversationId: undefined });
    const result = await fetchThreadAction({
      requestId: REQUEST_ID,
      relationshipId: REL_ID,
      includeFiles: true,
    });
    expect(result).toEqual({ success: true, messages: [], hasEarlier: false, files: [] });
    expect(mockListMessagesPage).not.toHaveBeenCalled();
    expect(mockListFiles).not.toHaveBeenCalled();
  });

  it('maps repo failures to a friendly error and logs', async () => {
    mockListMessagesPage.mockRejectedValue(new Error('boom'));
    const result = await fetchThreadAction({
      requestId: REQUEST_ID,
      relationshipId: REL_ID,
      includeFiles: false,
    });
    expect(result).toEqual({
      success: false,
      error: 'Could not load this conversation. Please try again.',
    });
    expect(log.error).toHaveBeenCalledWith(
      'Failed to fetch conversation thread',
      expect.any(Object)
    );
  });
});
