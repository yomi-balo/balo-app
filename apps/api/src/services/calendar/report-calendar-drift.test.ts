import { beforeEach, describe, expect, it, vi } from 'vitest';

const { mockProjection, mockTrack, mockRaise, mockPublish, mockUserId, mockLogError } = vi.hoisted(
  () => ({
    mockProjection: vi.fn(),
    mockTrack: vi.fn(),
    mockRaise: vi.fn(),
    mockPublish: vi.fn(),
    mockUserId: vi.fn(),
    mockLogError: vi.fn(),
  })
);

vi.mock('@balo/analytics/server', () => ({
  trackServer: mockTrack,
  CALENDAR_SERVER_EVENTS: { DRIFT_DETECTED: 'calendar_drift_detected' },
}));
vi.mock('@balo/shared/logging', () => ({
  createLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: mockLogError }),
}));
vi.mock('@balo/db', () => ({ findProjectionForMeeting: mockProjection }));
vi.mock('../admin-alerts/raise.js', () => ({ raiseAdminAlert: mockRaise }));
vi.mock('../meetings/delivering-party.js', () => ({ deliveringExpertUserId: mockUserId }));
vi.mock('../../notifications/publisher.js', () => ({
  notificationEvents: { publish: mockPublish },
}));

import {
  raiseNearStartDriftAlert,
  reportCalendarDrift,
  type ReportCalendarDriftInput,
} from './report-calendar-drift.js';

const NOW = new Date('2026-12-22T00:00:00.000Z');
const FIRST_PING = NOW.getTime() - 45_000;

function input(overrides: Partial<ReportCalendarDriftInput> = {}): ReportCalendarDriftInput {
  return {
    expertProfileId: 'expert-1',
    meetingId: 'meeting-1',
    action: 'moved',
    outcome: 'restored',
    contextType: 'case',
    scheduledStart: new Date(NOW.getTime() + 5 * 3_600_000),
    firstPingAt: FIRST_PING,
    managePath: '/cases/case-1',
    now: NOW,
    ...overrides,
  };
}

describe('reportCalendarDrift', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockUserId.mockResolvedValue('user-1');
    mockProjection.mockResolvedValue({ expertProfileId: 'expert-1' });
    mockRaise.mockResolvedValue(undefined);
    mockPublish.mockResolvedValue(undefined);
  });

  it('tracks the drift with no provider key, rounded hours and whole seconds', async () => {
    await reportCalendarDrift(
      input({ scheduledStart: new Date(NOW.getTime() + 5.26 * 3_600_000) })
    );

    expect(mockTrack).toHaveBeenCalledWith('calendar_drift_detected', {
      action: 'moved',
      outcome: 'restored',
      context_type: 'case',
      hours_before_start: 5.3,
      seconds_since_ping: 45,
      distinct_id: 'user-1',
    });
    expect(Object.keys(mockTrack.mock.calls[0]?.[1] as object)).not.toContain('provider');
  });

  it('falls back to the expert profile id when no user resolves', async () => {
    mockUserId.mockResolvedValue(null);
    await reportCalendarDrift(input());

    expect(mockTrack.mock.calls[0]?.[1]).toMatchObject({ distinct_id: 'expert-1' });
    expect(mockPublish).not.toHaveBeenCalled();
  });

  it('never raises the alert from the report; detection owns it', async () => {
    await reportCalendarDrift(
      input({ action: 'deleted', scheduledStart: new Date(NOW.getTime() + 90 * 60_000) })
    );
    expect(mockRaise).not.toHaveBeenCalled();
  });

  it('raises the one alert on detection only inside two hours of start', async () => {
    const base = {
      expertProfileId: 'expert-1',
      meetingId: 'meeting-1',
      now: NOW,
    };
    await raiseNearStartDriftAlert({
      ...base,
      action: 'moved',
      scheduledStart: new Date(NOW.getTime() + 5 * 3_600_000),
    });
    expect(mockRaise).not.toHaveBeenCalled();

    await raiseNearStartDriftAlert({
      ...base,
      action: 'resized',
      scheduledStart: new Date(NOW.getTime() + 30 * 60_000),
    });
    expect(mockRaise).not.toHaveBeenCalled();

    await raiseNearStartDriftAlert({
      ...base,
      action: 'deleted',
      scheduledStart: new Date(NOW.getTime() + 90 * 60_000),
    });
    expect(mockRaise).toHaveBeenCalledTimes(1);
    expect(mockRaise.mock.calls[0]?.[0]).toMatchObject({
      kind: 'calendar.drift_near_start',
      entityType: 'meeting',
      entityId: 'meeting-1',
    });
  });

  it('never alerts, emails or hands off for a resize', async () => {
    await reportCalendarDrift(
      input({ action: 'resized', scheduledStart: new Date(NOW.getTime() + 30 * 60_000) })
    );
    expect(mockTrack).toHaveBeenCalledTimes(1);
    expect(mockRaise).not.toHaveBeenCalled();
    expect(mockPublish).not.toHaveBeenCalled();
  });

  it('publishes the email only on a restored move or delete', async () => {
    await reportCalendarDrift(input({ action: 'deleted' }));
    expect(mockPublish).toHaveBeenCalledWith('calendar.drift_reverted', {
      correlationId: `calendar_drift_reverted:meeting-1:deleted:${FIRST_PING}`,
      userId: 'user-1',
      meetingId: 'meeting-1',
      change: 'deleted',
      scheduledStartIso: new Date(NOW.getTime() + 5 * 3_600_000).toISOString(),
      managePath: '/cases/case-1',
      canProposeNewTime: true,
    });

    mockPublish.mockClear();
    await reportCalendarDrift(input({ outcome: 'restore_failed' }));
    expect(mockPublish).not.toHaveBeenCalled();
  });

  it('publishes nothing when the meeting now belongs to another expert', async () => {
    mockProjection.mockResolvedValue({ expertProfileId: 'expert-2' });
    await reportCalendarDrift(input());
    expect(mockPublish).not.toHaveBeenCalled();
    expect(mockTrack).toHaveBeenCalledTimes(1);
  });

  it('resolves the email recipient from the meeting expert, not the job profile', async () => {
    await reportCalendarDrift(input());
    expect(mockUserId).toHaveBeenLastCalledWith('expert-1');
    expect(mockPublish).toHaveBeenCalledTimes(1);
  });

  it('marks a non-case call as unable to propose a new time', async () => {
    await reportCalendarDrift(
      input({ contextType: 'package_session', managePath: '/meetings/m1' })
    );
    expect(mockPublish.mock.calls[0]?.[1]).toMatchObject({ canProposeNewTime: false });
  });

  it('swallows a failing side effect and still runs the others', async () => {
    mockTrack.mockImplementation(() => {
      throw new Error('posthog down');
    });
    mockPublish.mockRejectedValue(new Error('queue down'));

    await expect(reportCalendarDrift(input())).resolves.toBeUndefined();
    expect(mockLogError).toHaveBeenCalledTimes(2);
  });
});
