import { describe, it, expect, vi, beforeEach } from 'vitest';

const REQUEST_ID = 'a0000000-0000-4000-8000-000000000001';
const REL_ID = 'b0000000-0000-4000-8000-000000000002';
const CONVERSATION_ID = 'd0000000-0000-4000-8000-000000000004';
const EXPERT_PROFILE_ID = 'c0000000-0000-4000-8000-000000000003';
const MESSAGE_ID = 'd0000000-0000-4000-8000-000000000004';
const CREATED_AT = new Date('2026-06-10T10:00:00Z');

vi.mock('server-only', () => ({}));

const mockPostMessage = vi.fn();
const mockMarkThreadRead = vi.fn();
vi.mock('@balo/db', () => ({
  conversationsRepository: {
    postMessage: (...args: unknown[]) => mockPostMessage(...args),
    markThreadRead: (...args: unknown[]) => mockMarkThreadRead(...args),
  },
}));

const mockRequireUser = vi.fn();
vi.mock('@/lib/auth/session', () => ({
  requireOnboardedUser: () => mockRequireUser(),
}));

const mockResolveAccess = vi.fn();
vi.mock('@/lib/project-request/resolve-conversation-access', () => ({
  resolveConversationAccess: (...args: unknown[]) => mockResolveAccess(...args),
}));

const mockPublishConversation = vi.fn();
vi.mock('@/lib/realtime/ably-server', () => ({
  publishConversationEvent: (...args: unknown[]) => mockPublishConversation(...args),
}));

const mockFindKickoffEngagementId = vi.fn();
vi.mock('@/lib/project-request/request-delivery', () => ({
  findKickoffEngagementId: (...args: unknown[]) => mockFindKickoffEngagementId(...args),
}));

const mockPublishNotification = vi.fn();
vi.mock('@/lib/notifications/publish', () => ({
  publishNotificationEvent: (...args: unknown[]) => mockPublishNotification(...args),
}));

const mockResolveClientRecipient = vi.fn();
vi.mock('@/lib/project-request/request-client-recipient', () => ({
  resolveRequestClientRecipientId: (...args: unknown[]) => mockResolveClientRecipient(...args),
}));

import { postConversationMessageAction } from './post-conversation-message';
import { log } from '@/lib/logging';

const USER = {
  id: 'user-client',
  firstName: 'Dana',
  lastName: 'Whitfield',
  companyId: 'company-1',
  platformRole: 'user',
};

const ACCESS_OK = {
  ok: true,
  conversationId: CONVERSATION_ID,
  ctx: { lens: 'client' },
  request: {
    id: REQUEST_ID,
    title: 'CPQ implementation',
    createdByUserId: 'user-client',
    companyId: 'company-1',
  },
  relationship: { id: REL_ID, expertProfileId: EXPERT_PROFILE_ID },
  recipient: { role: 'expert', expertProfileId: EXPERT_PROFILE_ID },
};

const VALID_INPUT = { requestId: REQUEST_ID, relationshipId: REL_ID, body: 'Hello Priya' };

describe('postConversationMessageAction', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockRequireUser.mockResolvedValue(USER);
    mockResolveAccess.mockResolvedValue(ACCESS_OK);
    mockPostMessage.mockImplementation((input: { body: string }) =>
      Promise.resolve({
        id: MESSAGE_ID,
        conversationId: CONVERSATION_ID,
        senderUserId: USER.id,
        body: input.body,
        createdAt: CREATED_AT,
        updatedAt: CREATED_AT,
        deletedAt: null,
      })
    );
    mockMarkThreadRead.mockResolvedValue({ lastReadAt: CREATED_AT });
    mockPublishConversation.mockResolvedValue(undefined);
    mockPublishNotification.mockResolvedValue(undefined);
    mockFindKickoffEngagementId.mockResolvedValue(undefined);
    mockResolveClientRecipient.mockResolvedValue('user-client');
  });

  it('rejects when not signed in', async () => {
    mockRequireUser.mockRejectedValue(new Error('Unauthorized'));
    const result = await postConversationMessageAction(VALID_INPUT);
    expect(result).toEqual({ success: false, error: 'You are not signed in.' });
    expect(mockPostMessage).not.toHaveBeenCalled();
  });

  it('rejects invalid input (bad uuid)', async () => {
    const result = await postConversationMessageAction({
      ...VALID_INPUT,
      relationshipId: 'nope',
    });
    expect(result).toEqual({ success: false, error: 'Invalid request.' });
  });

  it('gates on the default (live) admission, so a closed request refuses the post', async () => {
    await postConversationMessageAction(VALID_INPUT);
    expect(mockResolveAccess).toHaveBeenCalledWith(USER, REQUEST_ID, REL_ID);
  });

  it('returns the access guard error verbatim on denial', async () => {
    mockResolveAccess.mockResolvedValue({
      ok: false,
      error: 'You do not have access to this conversation.',
    });
    const result = await postConversationMessageAction(VALID_INPUT);
    expect(result).toEqual({
      success: false,
      error: 'You do not have access to this conversation.',
    });
    expect(mockPostMessage).not.toHaveBeenCalled();
  });

  it('rejects whitespace-only bodies after sanitisation', async () => {
    const result = await postConversationMessageAction({ ...VALID_INPUT, body: '   \n\n ' });
    expect(result).toEqual({ success: false, error: 'Type a message first.' });
    expect(mockPostMessage).not.toHaveBeenCalled();
  });

  it('rejects bodies over the plain-text limit', async () => {
    const result = await postConversationMessageAction({
      ...VALID_INPUT,
      body: 'a'.repeat(4001),
    });
    expect(result).toEqual({
      success: false,
      error: 'Keep your message under 4000 characters.',
    });
    expect(mockPostMessage).not.toHaveBeenCalled();
  });

  it('persists sanitised HTML (entities escaped, paragraphs wrapped)', async () => {
    const result = await postConversationMessageAction({
      ...VALID_INPUT,
      body: '<script>alert(1)</script>\n\nNext line',
    });
    expect(result.success).toBe(true);
    const persisted = mockPostMessage.mock.calls[0]?.[0] as { body: string };
    expect(persisted.body).not.toContain('<script>');
    expect(persisted.body).toContain('&lt;script&gt;');
    expect(persisted.body).toContain('<p>Next line</p>');
  });

  it('returns the message view, publishes realtime + notification, and marks read', async () => {
    const result = await postConversationMessageAction(VALID_INPUT);
    expect(result).toEqual({
      success: true,
      message: {
        id: MESSAGE_ID,
        conversationId: CONVERSATION_ID,
        bodyHtml: '<p>Hello Priya</p>',
        senderUserId: USER.id,
        senderName: 'Dana Whitfield',
        createdAtIso: CREATED_AT.toISOString(),
      },
    });
    // BAL-424: the Ably channel keys on the CONVERSATION, never the relationship.
    expect(mockPublishConversation).toHaveBeenCalledWith(
      CONVERSATION_ID,
      'message',
      expect.objectContaining({ id: MESSAGE_ID })
    );
    expect(mockPublishNotification).toHaveBeenCalledWith(
      'conversation.message_posted',
      expect.objectContaining({
        correlationId: MESSAGE_ID,
        conversationId: CONVERSATION_ID,
        contextType: 'relationship',
        contextId: REL_ID,
        projectRequestId: REQUEST_ID,
        sentDuringMeeting: false,
        recipientRole: 'expert',
        expertProfileId: EXPERT_PROFILE_ID,
        recipientId: undefined,
        senderName: 'Dana Whitfield',
        preview: 'Hello Priya',
      })
    );
    expect(mockMarkThreadRead).toHaveBeenCalledWith({
      conversationId: CONVERSATION_ID,
      userId: USER.id,
      at: CREATED_AT,
    });
    expect(log.info).toHaveBeenCalledWith('Conversation message posted', expect.any(Object));
  });

  it('carries the delivery engagement id once the request has been kicked off', async () => {
    mockResolveAccess.mockResolvedValue({
      ...ACCESS_OK,
      request: { ...ACCESS_OK.request, status: 'kickoff_approved' },
    });
    mockFindKickoffEngagementId.mockResolvedValue('eng-1');

    await postConversationMessageAction(VALID_INPUT);

    expect(mockFindKickoffEngagementId).toHaveBeenCalledWith(
      expect.objectContaining({ id: REQUEST_ID, status: 'kickoff_approved' })
    );
    expect(mockPublishNotification).toHaveBeenCalledWith(
      'conversation.message_posted',
      expect.objectContaining({ contextType: 'relationship', engagementId: 'eng-1' })
    );
  });

  it('leaves engagementId off the payload before kickoff', async () => {
    await postConversationMessageAction(VALID_INPUT);

    const payload = mockPublishNotification.mock.calls[0]?.[1] as Record<string, unknown>;
    expect(payload).not.toHaveProperty('engagementId');
  });

  it('still publishes, without engagementId, when the engagement lookup fails', async () => {
    mockFindKickoffEngagementId.mockRejectedValue(new Error('db hiccup'));

    const result = await postConversationMessageAction(VALID_INPUT);

    expect(result.success).toBe(true);
    const payload = mockPublishNotification.mock.calls[0]?.[1] as Record<string, unknown>;
    expect(payload).not.toHaveProperty('engagementId');
    expect(log.warn).toHaveBeenCalledWith(
      'Failed to resolve the kickoff engagement for a message notification',
      expect.objectContaining({ requestId: REQUEST_ID })
    );
  });

  it('routes the notification to the client when the sender is the expert', async () => {
    mockResolveAccess.mockResolvedValue({
      ...ACCESS_OK,
      ctx: { lens: 'expert' },
      recipient: { role: 'client', userId: 'user-client' },
    });
    await postConversationMessageAction(VALID_INPUT);
    expect(mockPublishNotification).toHaveBeenCalledWith(
      'conversation.message_posted',
      expect.objectContaining({
        recipientRole: 'client',
        recipientId: 'user-client',
        expertProfileId: undefined,
      })
    );
  });

  it('does not resolve a client recipient for an expert-bound message', async () => {
    await postConversationMessageAction(VALID_INPUT);
    expect(mockResolveClientRecipient).not.toHaveBeenCalled();
  });

  describe('client-bound notice recipient (BAL-690)', () => {
    const EXPERT_SENDER_ACCESS = {
      ...ACCESS_OK,
      ctx: { lens: 'expert' },
      recipient: { role: 'client', userId: 'user-client' },
    };

    it('resolves the recipient from the request and the creator candidate', async () => {
      mockResolveAccess.mockResolvedValue(EXPERT_SENDER_ACCESS);
      await postConversationMessageAction(VALID_INPUT);
      expect(mockResolveClientRecipient).toHaveBeenCalledWith({
        id: REQUEST_ID,
        companyId: 'company-1',
        createdByUserId: 'user-client',
      });
    });

    it('addresses the notice to the company owner when the creator left', async () => {
      mockResolveAccess.mockResolvedValue(EXPERT_SENDER_ACCESS);
      mockResolveClientRecipient.mockResolvedValue('user-owner');
      await postConversationMessageAction(VALID_INPUT);
      expect(mockPublishNotification).toHaveBeenCalledWith(
        'conversation.message_posted',
        expect.objectContaining({ recipientRole: 'client', recipientId: 'user-owner' })
      );
    });

    it('persists the message but skips the notice when no client recipient resolves', async () => {
      mockResolveAccess.mockResolvedValue(EXPERT_SENDER_ACCESS);
      mockResolveClientRecipient.mockResolvedValue(undefined);
      const result = await postConversationMessageAction(VALID_INPUT);
      expect(result.success).toBe(true);
      expect(mockPostMessage).toHaveBeenCalled();
      expect(mockPublishNotification).not.toHaveBeenCalled();
    });
  });

  it('still succeeds when the notification publish rejects (fire-and-forget)', async () => {
    mockPublishNotification.mockRejectedValue(new Error('engine down'));
    const result = await postConversationMessageAction(VALID_INPUT);
    expect(result.success).toBe(true);
  });

  it('still succeeds when the read watermark write fails', async () => {
    mockMarkThreadRead.mockRejectedValue(new Error('db hiccup'));
    const result = await postConversationMessageAction(VALID_INPUT);
    expect(result.success).toBe(true);
    expect(log.warn).toHaveBeenCalledWith(
      'Failed to advance read watermark after post',
      expect.any(Object)
    );
  });

  it('maps repo failures to a friendly error and logs', async () => {
    mockPostMessage.mockRejectedValue(new Error('insert failed'));
    const result = await postConversationMessageAction(VALID_INPUT);
    expect(result).toEqual({
      success: false,
      error: 'Could not send your message. Please try again.',
    });
    expect(log.error).toHaveBeenCalledWith(
      'Failed to post conversation message',
      expect.objectContaining({ error: 'insert failed' })
    );
  });
});
