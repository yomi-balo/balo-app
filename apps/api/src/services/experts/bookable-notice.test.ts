import { describe, it, expect, vi, beforeEach } from 'vitest';

const { mockListCandidates, mockPublish, mockTrackServer, mockLog } = vi.hoisted(() => ({
  mockListCandidates: vi.fn(),
  mockPublish: vi.fn(),
  mockTrackServer: vi.fn(),
  mockLog: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

vi.mock('@balo/db', () => ({
  caseMissedCallsRepository: { listBookableNoticeCandidates: mockListCandidates },
}));

vi.mock('@balo/shared/logging', () => ({ createLogger: () => mockLog }));

vi.mock('@balo/analytics/server', () => ({
  trackServer: mockTrackServer,
  EXPERT_SETUP_SERVER_EVENTS: { BOOKABLE_NOTICE_SENT: 'expert_bookable_notice_sent' },
}));

vi.mock('../../notifications/publisher.js', () => ({
  notificationEvents: { publish: mockPublish },
}));

const { notifyClientsExpertBookable } = await import('./bookable-notice.js');

function candidate(
  engagementId: string,
  reason: 'missed_call' | 'opened_by_message'
): Record<string, unknown> {
  return {
    engagementId,
    caseTitle: `Case ${engagementId}`,
    recipientUserId: `user-${engagementId}`,
    reason,
  };
}

describe('notifyClientsExpertBookable', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockPublish.mockResolvedValue(undefined);
  });

  it('publishes one notice per candidate and tracks one event per reason', async () => {
    mockListCandidates.mockResolvedValue({
      expertFirstName: 'Priya',
      candidates: [
        candidate('e1', 'missed_call'),
        candidate('e2', 'opened_by_message'),
        candidate('e3', 'missed_call'),
      ],
    });

    await notifyClientsExpertBookable('profile-1');

    expect(mockListCandidates).toHaveBeenCalledWith('profile-1');
    expect(mockPublish).toHaveBeenCalledTimes(3);
    expect(mockPublish).toHaveBeenCalledWith(
      'expert.bookable_on_case',
      expect.objectContaining({
        engagementId: 'e1',
        recipientId: 'user-e1',
        expertFirstName: 'Priya',
        caseTitle: 'Case e1',
        reason: 'missed_call',
        correlationId: expect.any(String),
      })
    );
    expect(mockTrackServer).toHaveBeenCalledTimes(2);
    expect(mockTrackServer).toHaveBeenCalledWith('expert_bookable_notice_sent', {
      expert_id: 'profile-1',
      case_count: 2,
      reason: 'missed_call',
      distinct_id: 'profile-1',
    });
    expect(mockTrackServer).toHaveBeenCalledWith('expert_bookable_notice_sent', {
      expert_id: 'profile-1',
      case_count: 1,
      reason: 'opened_by_message',
      distinct_id: 'profile-1',
    });
  });

  it('mints a distinct correlation id per notice', async () => {
    mockListCandidates.mockResolvedValue({
      expertFirstName: 'Priya',
      candidates: [candidate('e1', 'missed_call'), candidate('e2', 'missed_call')],
    });

    await notifyClientsExpertBookable('profile-1');

    const ids = mockPublish.mock.calls.map((call) => {
      const [, payload] = call as [string, { correlationId: string }];
      return payload.correlationId;
    });
    expect(new Set(ids).size).toBe(2);
  });

  it('publishes and tracks nothing when no client is waiting', async () => {
    mockListCandidates.mockResolvedValue({ expertFirstName: 'Priya', candidates: [] });

    await notifyClientsExpertBookable('profile-1');

    expect(mockPublish).not.toHaveBeenCalled();
    expect(mockTrackServer).not.toHaveBeenCalled();
  });

  it('logs and never throws when the read fails', async () => {
    mockListCandidates.mockRejectedValue(new Error('db down'));

    await expect(notifyClientsExpertBookable('profile-1')).resolves.toBeUndefined();

    expect(mockLog.error).toHaveBeenCalledWith(
      expect.objectContaining({ expertProfileId: 'profile-1', error: 'db down' }),
      'Failed to notify clients that an expert is bookable'
    );
    expect(mockPublish).not.toHaveBeenCalled();
  });

  it('logs and never throws when a publish fails', async () => {
    mockListCandidates.mockResolvedValue({
      expertFirstName: 'Priya',
      candidates: [candidate('e1', 'missed_call')],
    });
    mockPublish.mockRejectedValue(new Error('queue down'));

    await expect(notifyClientsExpertBookable('profile-1')).resolves.toBeUndefined();

    expect(mockLog.error).toHaveBeenCalled();
    expect(mockTrackServer).not.toHaveBeenCalled();
  });
});
