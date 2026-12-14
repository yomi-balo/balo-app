import { beforeEach, describe, expect, it, vi } from 'vitest';

const USER_ID = 'user-1';
const COMPANY_ID = '22222222-2222-4222-8222-222222222222';
const EXPERT_ID = '11111111-1111-4111-8111-111111111111';
const NONCE = '33333333-3333-4333-8333-333333333333';

const mockRequireOnboardedUser = vi.fn();
const mockIsImpersonated = vi.fn();
const mockListEligible = vi.fn();
const mockFindMessageTarget = vi.fn();
const mockFindSummariesByIds = vi.fn();
const mockOpenWithFirstMessage = vi.fn();
const mockFindByKey = vi.fn();
const mockMarkThreadRead = vi.fn();
const mockIsUniqueViolation = vi.fn();
const mockCheckRateLimit = vi.fn();
const mockEnforceCaseCreate = vi.fn();
const mockPublish = vi.fn();
const mockTrackServer = vi.fn();
const mockLogInfo = vi.fn();
const mockLogWarn = vi.fn();
const mockLogError = vi.fn();

vi.mock('server-only', () => ({}));
vi.mock('@balo/db', () => ({
  caseEngagementsRepository: {
    openWithFirstMessage: (...a: unknown[]) => mockOpenWithFirstMessage(...a),
    findByBookingIdempotencyKey: (...a: unknown[]) => mockFindByKey(...a),
  },
  companiesRepository: {
    findSummariesByIds: (...a: unknown[]) => mockFindSummariesByIds(...a),
  },
  conversationsRepository: { markThreadRead: (...a: unknown[]) => mockMarkThreadRead(...a) },
  expertsRepository: { findMessageTarget: (...a: unknown[]) => mockFindMessageTarget(...a) },
  partyMembershipsRepository: {
    listCapabilityEligibleCompanies: (...a: unknown[]) => mockListEligible(...a),
  },
  isUniqueViolation: (...a: unknown[]) => mockIsUniqueViolation(...a),
}));
vi.mock('@/lib/auth/session', () => ({
  requireOnboardedUser: (...a: unknown[]) => mockRequireOnboardedUser(...a),
}));
vi.mock('@/lib/auth/impersonation', () => ({
  isImpersonatedSession: (...a: unknown[]) => mockIsImpersonated(...a),
}));
vi.mock('@/lib/authz', () => ({ CAPABILITIES: { PARTICIPATE: 'participate' } }));
vi.mock('@/lib/analytics/server', () => ({
  trackServerAndFlush: (...a: unknown[]) => mockTrackServer(...a),
  CASE_MESSAGING_SERVER_EVENTS: {
    CASE_OPENED_BY_MESSAGE: 'case_opened_by_message',
    CASE_FIRST_EXPERT_REPLY: 'case_first_expert_reply',
  },
}));
vi.mock('@/lib/booking/booking-idempotency', () => ({
  deriveBookingIdempotencyKey: (userId: string, nonce: string) => `key:${userId}:${nonce}`,
}));
vi.mock('@/lib/booking/case-create-rate-limit', () => ({
  enforceCaseCreateRateLimit: (...a: unknown[]) => mockEnforceCaseCreate(...a),
}));
vi.mock('@/lib/logging', () => ({
  log: {
    info: (...a: unknown[]) => mockLogInfo(...a),
    warn: (...a: unknown[]) => mockLogWarn(...a),
    error: (...a: unknown[]) => mockLogError(...a),
  },
  errorMessage: (e: unknown) => (e instanceof Error ? e.message : String(e)),
}));
vi.mock('@/lib/notifications/publish', () => ({
  publishNotificationEvent: (...a: unknown[]) => mockPublish(...a),
}));
vi.mock('@/lib/rate-limit/shared-counter', () => ({
  checkSharedRateLimit: (...a: unknown[]) => mockCheckRateLimit(...a),
}));

import { openCaseByMessageAction } from './open-case-by-message';

const MESSAGE = 'Our org has about 40k accounts and the sharing recalculation takes hours.';

function input(overrides: Record<string, unknown> = {}) {
  return {
    expertProfileId: EXPERT_ID,
    title: 'Sharing rules are slow',
    message: MESSAGE,
    nonce: NONCE,
    ...overrides,
  };
}

const TARGET = {
  userId: 'expert-user',
  firstName: 'Anil',
  lastName: 'Pilania',
  agencyName: 'Cloud Partners',
  bookable: false,
  legacyBubbleId: null,
  lastActiveAt: null,
  hasActiveCalendar: true,
};

beforeEach(() => {
  vi.resetAllMocks();
  mockRequireOnboardedUser.mockResolvedValue({
    id: USER_ID,
    firstName: 'Dana',
    lastName: 'Lee',
    companyId: COMPANY_ID,
  });
  mockIsImpersonated.mockReturnValue(false);
  mockListEligible.mockResolvedValue([{ id: COMPANY_ID, name: 'Northwind', logoUrl: null }]);
  mockFindMessageTarget.mockResolvedValue(TARGET);
  mockFindSummariesByIds.mockResolvedValue([
    { id: COMPANY_ID, name: 'Northwind', isPersonal: false },
  ]);
  mockCheckRateLimit.mockResolvedValue({ allowed: true });
  mockEnforceCaseCreate.mockResolvedValue({ ok: true });
  mockOpenWithFirstMessage.mockResolvedValue({
    caseRow: { id: 'case-1' },
    conversationId: 'conv-1',
    messageId: 'msg-1',
    messageCreatedAt: new Date('2026-12-14T00:00:00Z'),
  });
  mockMarkThreadRead.mockResolvedValue(undefined);
  mockPublish.mockResolvedValue(undefined);
  mockIsUniqueViolation.mockReturnValue(false);
});

describe('openCaseByMessageAction', () => {
  it('opens the case, publishes exactly case.opened_by_message and tracks the open', async () => {
    const result = await openCaseByMessageAction(input());

    expect(result).toEqual({ ok: true, engagementId: 'case-1', bookable: false });
    expect(mockOpenWithFirstMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        companyId: COMPANY_ID,
        expertProfileId: EXPERT_ID,
        title: 'Sharing rules are slow',
        actorUserId: USER_ID,
        bookingIdempotencyKey: `key:${USER_ID}:${NONCE}`,
        firstMessage: { senderUserId: USER_ID, body: expect.stringContaining('40k accounts') },
      })
    );
    expect(mockPublish).toHaveBeenCalledTimes(1);
    expect(mockPublish).toHaveBeenCalledWith('case.opened_by_message', {
      correlationId: 'case-1',
      engagementId: 'case-1',
      expertProfileId: EXPERT_ID,
      companyId: COMPANY_ID,
      clientUserId: USER_ID,
      clientName: 'Dana Lee',
      clientCompanyName: 'Northwind',
      expertName: 'Anil Pilania',
      expertAgencyName: 'Cloud Partners',
      caseTitle: 'Sharing rules are slow',
      messagePreview: MESSAGE,
      expertSignedIn: true,
      expertHasCalendar: true,
    });
    expect(mockPublish).not.toHaveBeenCalledWith('conversation.message_posted', expect.anything());
    expect(mockTrackServer).toHaveBeenCalledWith('case_opened_by_message', {
      expert_id: EXPERT_ID,
      company_id: COMPANY_ID,
      expert_signed_in: true,
      engagement_id: 'case-1',
      distinct_id: USER_ID,
    });
    expect(mockMarkThreadRead).toHaveBeenCalledWith({
      conversationId: 'conv-1',
      userId: USER_ID,
      at: new Date('2026-12-14T00:00:00Z'),
    });
    expect(mockLogInfo).toHaveBeenCalledWith('Case opened by message', {
      engagementId: 'case-1',
      companyId: COMPANY_ID,
      expertProfileId: EXPERT_ID,
    });
  });

  it('reports a migrated expert who has never signed in as not signed in', async () => {
    mockFindMessageTarget.mockResolvedValue({ ...TARGET, legacyBubbleId: 'bub-1' });
    await openCaseByMessageAction(input());
    expect(mockPublish).toHaveBeenCalledWith(
      'case.opened_by_message',
      expect.objectContaining({ expertSignedIn: false })
    );
  });

  it('cuts a long preview to 157 characters plus an ellipsis', async () => {
    const long = 'word '.repeat(60).trim();
    await openCaseByMessageAction(input({ message: long }));
    const payload = mockPublish.mock.calls[0]?.[1] as { messagePreview: string };
    expect(payload.messagePreview).toHaveLength(158);
    expect(payload.messagePreview.endsWith('…')).toBe(true);
  });

  it('allows a paused expert (the target read does not require availability)', async () => {
    const result = await openCaseByMessageAction(input());
    expect(result.ok).toBe(true);
  });

  it('refuses a user who has not finished onboarding', async () => {
    mockRequireOnboardedUser.mockRejectedValue(new Error('Onboarding not completed'));
    expect(await openCaseByMessageAction(input())).toEqual({
      ok: false,
      code: 'onboarding_required',
    });
    expect(mockOpenWithFirstMessage).not.toHaveBeenCalled();
  });

  it.each([
    ['a short title', { title: 'Hi' }],
    ['a short message', { message: 'Too short' }],
    ['a non-uuid expert', { expertProfileId: 'nope' }],
    ['a non-uuid nonce', { nonce: 'nope' }],
    ['an unknown field', { extra: true }],
  ])('rejects %s as invalid_request', async (_label, overrides) => {
    expect(await openCaseByMessageAction(input(overrides))).toEqual({
      ok: false,
      code: 'invalid_request',
    });
    expect(mockOpenWithFirstMessage).not.toHaveBeenCalled();
  });

  it('refuses an impersonated session and logs a warning', async () => {
    mockIsImpersonated.mockReturnValue(true);
    expect(await openCaseByMessageAction(input())).toEqual({
      ok: false,
      code: 'impersonation_refused',
    });
    expect(mockLogWarn).toHaveBeenCalled();
    expect(mockOpenWithFirstMessage).not.toHaveBeenCalled();
  });

  it('publishes a null client company for a personal workspace', async () => {
    mockFindSummariesByIds.mockResolvedValue([
      { id: COMPANY_ID, name: 'Dana Lee', isPersonal: true },
    ]);

    await openCaseByMessageAction(input());

    expect(mockFindSummariesByIds).toHaveBeenCalledWith([COMPANY_ID]);
    expect(mockPublish).toHaveBeenCalledWith(
      'case.opened_by_message',
      expect.objectContaining({ clientName: 'Dana Lee', clientCompanyName: null })
    );
  });

  it('returns no_company when the sender holds participate on no company', async () => {
    mockListEligible.mockResolvedValue([]);
    expect(await openCaseByMessageAction(input())).toEqual({ ok: false, code: 'no_company' });
    expect(mockListEligible).toHaveBeenCalledWith(USER_ID, 'participate');
  });

  it('takes the only eligible company when the active one is not eligible', async () => {
    mockListEligible.mockResolvedValue([{ id: 'other-co', name: 'Other', logoUrl: null }]);
    mockFindSummariesByIds.mockResolvedValue([
      { id: 'other-co', name: 'Other', isPersonal: false },
    ]);
    await openCaseByMessageAction(input());
    expect(mockOpenWithFirstMessage).toHaveBeenCalledWith(
      expect.objectContaining({ companyId: 'other-co' })
    );
  });

  it('asks for a company choice when several are eligible and none is active', async () => {
    mockListEligible.mockResolvedValue([
      { id: 'co-a', name: 'A', logoUrl: null },
      { id: 'co-b', name: 'B', logoUrl: null },
    ]);
    expect(await openCaseByMessageAction(input())).toEqual({
      ok: false,
      code: 'company_selection_required',
    });
  });

  it('prefers the active company when it is among several eligible ones', async () => {
    mockListEligible.mockResolvedValue([
      { id: 'co-a', name: 'A', logoUrl: null },
      { id: COMPANY_ID, name: 'Northwind', logoUrl: null },
    ]);
    await openCaseByMessageAction(input());
    expect(mockOpenWithFirstMessage).toHaveBeenCalledWith(
      expect.objectContaining({ companyId: COMPANY_ID })
    );
  });

  it('returns expert_unavailable for a non-public expert', async () => {
    mockFindMessageTarget.mockResolvedValue(null);
    expect(await openCaseByMessageAction(input())).toEqual({
      ok: false,
      code: 'expert_unavailable',
    });
  });

  it('returns failed, not expert_unavailable, when the company cannot be read', async () => {
    mockFindSummariesByIds.mockResolvedValue([]);
    expect(await openCaseByMessageAction(input())).toEqual({ ok: false, code: 'failed' });
    expect(mockOpenWithFirstMessage).not.toHaveBeenCalled();
  });

  it('returns cannot_message_self when the expert is the sender', async () => {
    mockFindMessageTarget.mockResolvedValue({ ...TARGET, userId: USER_ID });
    expect(await openCaseByMessageAction(input())).toEqual({
      ok: false,
      code: 'cannot_message_self',
    });
  });

  it('returns rate_limited, keyed by company, and writes nothing', async () => {
    mockCheckRateLimit.mockResolvedValue({ allowed: false, retryAfterSeconds: 60 });
    expect(await openCaseByMessageAction(input())).toEqual({ ok: false, code: 'rate_limited' });
    expect(mockCheckRateLimit).toHaveBeenCalledWith('case-message-open', { id: COMPANY_ID });
    expect(mockOpenWithFirstMessage).not.toHaveBeenCalled();
    expect(mockPublish).not.toHaveBeenCalled();
  });

  it('returns rate_limited from the per-user case-creation cap before any write', async () => {
    mockEnforceCaseCreate.mockResolvedValue({ ok: false, code: 'rate_limited' });
    expect(await openCaseByMessageAction(input())).toEqual({ ok: false, code: 'rate_limited' });
    expect(mockEnforceCaseCreate).toHaveBeenCalledWith(USER_ID);
    expect(mockOpenWithFirstMessage).not.toHaveBeenCalled();
    expect(mockPublish).not.toHaveBeenCalled();
  });

  it('fails closed, writing nothing, when the per-user cap cannot be read', async () => {
    mockEnforceCaseCreate.mockResolvedValue({ ok: false, code: 'booking_failed' });
    expect(await openCaseByMessageAction(input())).toEqual({ ok: false, code: 'failed' });
    expect(mockOpenWithFirstMessage).not.toHaveBeenCalled();
    expect(mockPublish).not.toHaveBeenCalled();
  });

  describe('a replay of an already-opened case', () => {
    beforeEach(() => {
      mockFindByKey.mockResolvedValue({
        id: 'case-1',
        companyId: COMPANY_ID,
        expertProfileId: EXPERT_ID,
      });
    });

    it('is looked up before any limiter and is never refused by one', async () => {
      mockEnforceCaseCreate.mockResolvedValue({ ok: false, code: 'rate_limited' });
      mockCheckRateLimit.mockResolvedValue({ allowed: false, retryAfterSeconds: 60 });
      expect(await openCaseByMessageAction(input())).toEqual({
        ok: true,
        engagementId: 'case-1',
        bookable: false,
      });
      expect(mockEnforceCaseCreate).not.toHaveBeenCalled();
      expect(mockCheckRateLimit).not.toHaveBeenCalled();
      expect(mockOpenWithFirstMessage).not.toHaveBeenCalled();
      expect(mockPublish).not.toHaveBeenCalled();
    });
  });

  describe('a duplicate submit (unique violation)', () => {
    beforeEach(() => {
      mockOpenWithFirstMessage.mockRejectedValue(new Error('duplicate key'));
      mockIsUniqueViolation.mockReturnValue(true);
    });

    it('returns the case the racing submit wrote, without publishing again', async () => {
      mockFindByKey.mockResolvedValueOnce(undefined).mockResolvedValue({
        id: 'case-1',
        companyId: COMPANY_ID,
        expertProfileId: EXPERT_ID,
      });
      expect(await openCaseByMessageAction(input())).toEqual({
        ok: true,
        engagementId: 'case-1',
        bookable: false,
      });
      expect(mockFindByKey).toHaveBeenCalledTimes(2);
      expect(mockFindByKey).toHaveBeenCalledWith(`key:${USER_ID}:${NONCE}`);
      expect(mockPublish).not.toHaveBeenCalled();
      expect(mockTrackServer).not.toHaveBeenCalled();
    });

    it('fails when the keyed case is for a company the sender cannot act for', async () => {
      mockFindByKey.mockResolvedValue({
        id: 'case-1',
        companyId: 'someone-else',
        expertProfileId: EXPERT_ID,
      });
      expect(await openCaseByMessageAction(input())).toEqual({ ok: false, code: 'failed' });
    });

    it('fails when the keyed case names a different expert', async () => {
      mockFindByKey.mockResolvedValue({
        id: 'case-1',
        companyId: COMPANY_ID,
        expertProfileId: 'another-expert',
      });
      expect(await openCaseByMessageAction(input())).toEqual({ ok: false, code: 'failed' });
    });

    it('fails when no case is found by the key', async () => {
      mockFindByKey.mockResolvedValue(undefined);
      expect(await openCaseByMessageAction(input())).toEqual({ ok: false, code: 'failed' });
    });
  });

  it('returns failed and logs an error when the write throws', async () => {
    mockOpenWithFirstMessage.mockRejectedValue(new Error('db down'));
    expect(await openCaseByMessageAction(input())).toEqual({ ok: false, code: 'failed' });
    expect(mockLogError).toHaveBeenCalledWith(
      'Failed to open a case by message',
      expect.objectContaining({ userId: USER_ID, error: 'db down' })
    );
    expect(mockPublish).not.toHaveBeenCalled();
  });

  it('still publishes and tracks when the read watermark fails', async () => {
    mockMarkThreadRead.mockRejectedValue(new Error('watermark'));
    const result = await openCaseByMessageAction(input());
    expect(result).toEqual({ ok: true, engagementId: 'case-1', bookable: false });
    expect(mockLogWarn).toHaveBeenCalledWith(
      'Failed to advance read watermark after opening a case by message',
      expect.objectContaining({ engagementId: 'case-1' })
    );
    expect(mockPublish).toHaveBeenCalledTimes(1);
    expect(mockTrackServer).toHaveBeenCalledTimes(1);
  });

  it('still tracks the open and advances the watermark when the publish fails', async () => {
    mockPublish.mockRejectedValue(new Error('publish'));
    const result = await openCaseByMessageAction(input());
    expect(result).toEqual({ ok: true, engagementId: 'case-1', bookable: false });
    expect(mockMarkThreadRead).toHaveBeenCalledTimes(1);
    expect(mockTrackServer).toHaveBeenCalledTimes(1);
    expect(mockLogWarn).toHaveBeenCalledWith(
      'Failed to publish case.opened_by_message after opening a case by message',
      expect.objectContaining({ engagementId: 'case-1', error: 'publish' })
    );
  });

  it('still returns the case when the analytics call throws', async () => {
    mockTrackServer.mockImplementation(() => {
      throw new Error('analytics');
    });
    const result = await openCaseByMessageAction(input());
    expect(result).toEqual({ ok: true, engagementId: 'case-1', bookable: false });
    expect(mockPublish).toHaveBeenCalledTimes(1);
    expect(mockLogWarn).toHaveBeenCalledWith(
      'Failed to track the open after opening a case by message',
      expect.objectContaining({ engagementId: 'case-1', error: 'analytics' })
    );
  });
});
