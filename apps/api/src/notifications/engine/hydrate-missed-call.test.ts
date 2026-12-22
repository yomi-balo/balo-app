import { describe, it, expect, vi, beforeEach } from 'vitest';

const { mockFindExpertReachFacts, mockFindLiveMessageBody, mockConversationIds } = vi.hoisted(
  () => ({
    mockFindExpertReachFacts: vi.fn(),
    mockFindLiveMessageBody: vi.fn(),
    mockConversationIds: vi.fn(),
  })
);

vi.mock('@balo/db', () => ({
  caseMissedCallsRepository: { findExpertReachFacts: mockFindExpertReachFacts },
  conversationContextKey: (ref: { contextType: string; contextId: string }) =>
    `${ref.contextType}:${ref.contextId}`,
  conversationsRepository: {
    findLiveMessageBody: mockFindLiveMessageBody,
    conversationIdsForContexts: mockConversationIds,
  },
}));

import {
  hydrateMissedCallExpertFacts,
  MISSED_CALL_MESSAGE_MAX_CHARS,
} from './hydrate-missed-call.js';

const facts = {
  expertFirstName: 'Sandy',
  expertLastName: 'Cho',
  agencyName: 'CloudPeak',
  legacyBubbleId: 'bubble-1',
  lastActiveAt: null,
  phoneVerified: true,
  hasActiveCalendar: false,
  bookable: false,
};

const noAnswer = { engagementId: 'eng-1', callerSide: 'client', callerUserId: 'caller-1' };

beforeEach(() => {
  vi.clearAllMocks();
  mockFindExpertReachFacts.mockResolvedValue(facts);
  mockConversationIds.mockResolvedValue(new Map([['engagement:eng-1', 'conv-1']]));
});

describe('hydrateMissedCallExpertFacts', () => {
  it('sets the reach facts as strings and booleans, with the expert and agency label', async () => {
    const data: Record<string, unknown> = {};
    await hydrateMissedCallExpertFacts('call.no_answer', noAnswer, data);

    expect(mockFindExpertReachFacts).toHaveBeenCalledWith('eng-1');
    expect(data).toEqual({
      expertSignedIn: false,
      expertBookable: false,
      expertHasCalendar: false,
      expertPhoneVerified: true,
      calleeExpertLabel: 'Sandy Cho @ CloudPeak',
    });
    expect(mockFindLiveMessageBody).not.toHaveBeenCalled();
  });

  it.each([
    ['an expert caller', 'call.no_answer', { engagementId: 'eng-1', callerSide: 'expert' }],
    ['an unrelated event', 'call.ringing', noAnswer],
    ['a payload with no engagement', 'call.no_answer', { callerSide: 'client' }],
  ])('does nothing for %s', async (_label, event, payload) => {
    const data: Record<string, unknown> = {};
    await hydrateMissedCallExpertFacts(event, payload, data);

    expect(data).toEqual({});
    expect(mockFindExpertReachFacts).not.toHaveBeenCalled();
  });

  it('leaves the facts unset when the case has no readable expert', async () => {
    mockFindExpertReachFacts.mockResolvedValue(undefined);
    const data: Record<string, unknown> = {};
    await hydrateMissedCallExpertFacts('call.no_answer', noAnswer, data);

    expect(data).toEqual({});
  });

  it('quotes the left message as plain text on the message path', async () => {
    mockFindLiveMessageBody.mockResolvedValue('<p>Can we <em>talk</em> now</p>');
    const data: Record<string, unknown> = {};
    await hydrateMissedCallExpertFacts(
      'call.missed_email_due',
      { ...noAnswer, leftMessageId: 'msg-1' },
      data
    );

    expect(mockFindLiveMessageBody).toHaveBeenCalledWith({
      messageId: 'msg-1',
      conversationId: 'conv-1',
      senderUserId: 'caller-1',
    });
    expect(data.leftMessage).toBe('Can we talk now');
  });

  it('reads no message when the case has no conversation', async () => {
    mockConversationIds.mockResolvedValue(new Map());
    const data: Record<string, unknown> = {};
    await hydrateMissedCallExpertFacts(
      'call.missed_email_due',
      { ...noAnswer, leftMessageId: 'msg-1' },
      data
    );

    expect(mockFindLiveMessageBody).not.toHaveBeenCalled();
    expect(data).not.toHaveProperty('leftMessage');
  });

  it('cuts a long message at the limit with an ellipsis', async () => {
    mockFindLiveMessageBody.mockResolvedValue(`<p>${'a'.repeat(900)}</p>`);
    const data: Record<string, unknown> = {};
    await hydrateMissedCallExpertFacts(
      'call.missed_email_due',
      { ...noAnswer, leftMessageId: 'msg-1' },
      data
    );

    expect(data.leftMessage).toBe(`${'a'.repeat(MISSED_CALL_MESSAGE_MAX_CHARS)}…`);
  });

  it.each([
    ['deleted', undefined],
    ['blank', '<p> </p>'],
  ])('sets no message when it is %s', async (_label, body) => {
    mockFindLiveMessageBody.mockResolvedValue(body);
    const data: Record<string, unknown> = {};
    await hydrateMissedCallExpertFacts(
      'call.missed_email_due',
      { ...noAnswer, leftMessageId: 'msg-1' },
      data
    );

    expect(data).not.toHaveProperty('leftMessage');
  });

  it('reads no message on call.no_answer even if a leftMessageId rode along', async () => {
    await hydrateMissedCallExpertFacts('call.no_answer', { ...noAnswer, leftMessageId: 'm' }, {});
    expect(mockFindLiveMessageBody).not.toHaveBeenCalled();
  });
});
