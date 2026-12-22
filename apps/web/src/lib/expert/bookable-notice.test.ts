import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('server-only', () => ({}));

const { mockList, mockPublishNow, mockTrack, mockLog, mockRunAfterResponse } = vi.hoisted(() => ({
  mockList: vi.fn(),
  mockPublishNow: vi.fn(),
  mockTrack: vi.fn(),
  mockLog: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
  mockRunAfterResponse: vi.fn(),
}));

vi.mock('@balo/db', () => ({
  caseMissedCallsRepository: { listBookableNoticeCandidates: mockList },
}));
vi.mock('@/lib/logging', () => ({ log: mockLog }));
vi.mock('@/lib/analytics/server', () => ({
  trackServerAndFlush: mockTrack,
  EXPERT_SETUP_SERVER_EVENTS: { BOOKABLE_NOTICE_SENT: 'expert_bookable_notice_sent' },
}));
vi.mock('@/lib/notifications/publish', () => ({ publishNotificationEventNow: mockPublishNow }));
vi.mock('@/lib/after-response', () => ({ runAfterResponse: mockRunAfterResponse }));

const { notifyClientsExpertBookableAfterResponse } = await import('./bookable-notice');

async function run(expertProfileId: string): Promise<void> {
  notifyClientsExpertBookableAfterResponse(expertProfileId);
  const call = mockRunAfterResponse.mock.calls[0];
  if (call === undefined) throw new Error('nothing was deferred');
  expect(call[0]).toBe('bookable notice');
  await call[1]();
}

describe('notifyClientsExpertBookableAfterResponse (BAL-707)', () => {
  beforeEach(() => vi.clearAllMocks());

  it('publishes one expert.bookable_on_case per candidate and tracks per reason', async () => {
    mockList.mockResolvedValue({
      expertFirstName: 'Sam',
      candidates: [
        { engagementId: 'e1', caseTitle: 'Case A', recipientUserId: 'u1', reason: 'missed_call' },
        {
          engagementId: 'e2',
          caseTitle: 'Case B',
          recipientUserId: 'u2',
          reason: 'opened_by_message',
        },
        { engagementId: 'e3', caseTitle: 'Case C', recipientUserId: 'u3', reason: 'missed_call' },
      ],
    });

    await run('profile-1');

    expect(mockPublishNow).toHaveBeenCalledTimes(3);
    expect(mockPublishNow).toHaveBeenCalledWith(
      'expert.bookable_on_case',
      expect.objectContaining({
        engagementId: 'e1',
        recipientId: 'u1',
        expertFirstName: 'Sam',
        caseTitle: 'Case A',
        reason: 'missed_call',
        correlationId: expect.any(String),
      })
    );
    expect(mockTrack).toHaveBeenCalledTimes(2);
    expect(mockTrack).toHaveBeenCalledWith('expert_bookable_notice_sent', {
      expert_id: 'profile-1',
      case_count: 2,
      reason: 'missed_call',
      distinct_id: 'profile-1',
    });
    expect(mockTrack).toHaveBeenCalledWith('expert_bookable_notice_sent', {
      expert_id: 'profile-1',
      case_count: 1,
      reason: 'opened_by_message',
      distinct_id: 'profile-1',
    });
  });

  it('publishes and tracks nothing when no client is waiting', async () => {
    mockList.mockResolvedValue({ expertFirstName: 'Sam', candidates: [] });

    await run('profile-1');

    expect(mockPublishNow).not.toHaveBeenCalled();
    expect(mockTrack).not.toHaveBeenCalled();
  });

  it('logs and swallows a repository failure', async () => {
    mockList.mockRejectedValue(new Error('db down'));

    await expect(run('profile-1')).resolves.toBeUndefined();

    expect(mockLog.error).toHaveBeenCalledWith(
      'Failed to notify clients that an expert is bookable',
      expect.objectContaining({ expertProfileId: 'profile-1', error: 'db down' })
    );
    expect(mockPublishNow).not.toHaveBeenCalled();
  });
});
