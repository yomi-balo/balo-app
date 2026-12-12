import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

vi.mock('server-only', () => ({}));

const { mockPublish, mockTrack, mockLogInfo, mockLogError, mockAfter } = vi.hoisted(() => ({
  mockAfter: vi.fn(),
  mockPublish: vi.fn(),
  mockTrack: vi.fn(),
  mockLogInfo: vi.fn(),
  mockLogError: vi.fn(),
}));

const { mockMayAlert } = vi.hoisted(() => ({ mockMayAlert: vi.fn() }));
vi.mock('@/lib/authz/send-proposal-to-client', () => ({
  userMayReceiveContactAlerts: (...a: unknown[]) => mockMayAlert(...a),
}));
vi.mock('@/lib/notifications/publish', () => ({
  publishNotificationEventNow: (...a: unknown[]) => mockPublish(...a),
}));
vi.mock('@/lib/after-response', () => ({
  runAfterResponse: (...a: unknown[]) => mockAfter(...a),
}));
vi.mock('@/lib/analytics/server', async () => {
  const events = await import('@balo/analytics/events');
  return {
    trackServerAndFlush: (...a: unknown[]) => mockTrack(...a),
    PROPOSAL_SHARING_SERVER_EVENTS: events.PROPOSAL_SHARING_SERVER_EVENTS,
  };
});
vi.mock('@/lib/logging', () => ({
  log: {
    info: (...a: unknown[]) => mockLogInfo(...a),
    error: (...a: unknown[]) => mockLogError(...a),
  },
}));

import { reportContactLinkOpen as scheduleContactLinkOpenReport } from './report-contact-open';

/** Report, then run whatever the report deferred to after the response, as Next's `after()` would. */
async function reportContactLinkOpen(
  input: Parameters<typeof scheduleContactLinkOpenReport>[0]
): Promise<void> {
  scheduleContactLinkOpenReport(input);
  for (const [, work] of mockAfter.mock.calls as Array<[string, () => Promise<void>]>) {
    await work();
  }
}

const NOW = new Date('2026-12-12T10:00:00.000Z');

const link = {
  id: 'link-1',
  relationshipId: 'rel-1',
  isContactLink: true,
  recipientFirstName: 'Dana',
  createdAt: new Date('2026-12-12T05:30:00.000Z'),
};
const request = { id: 'req-1', title: 'CRM rebuild', baloOwnerUserId: 'owner-1' };

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  mockPublish.mockResolvedValue(undefined);
  mockMayAlert.mockResolvedValue(true);
});

afterEach(() => {
  vi.useRealTimers();
});

describe('reportContactLinkOpen — after the response', () => {
  it('only schedules on the first open of a contact link, and reads and publishes nothing before the callback runs', () => {
    scheduleContactLinkOpenReport({ link, accessCount: 1, request });

    expect(mockAfter).toHaveBeenCalledTimes(1);
    expect(mockAfter).toHaveBeenCalledWith('contact link open report', expect.any(Function));
    expect(mockMayAlert).not.toHaveBeenCalled();
    expect(mockPublish).not.toHaveBeenCalled();
    expect(mockTrack).not.toHaveBeenCalled();
  });

  it.each([
    ['a repeat open', { link, accessCount: 2, request }],
    ['no increment', { link, accessCount: undefined, request }],
    ['a colleague link', { link: { ...link, isContactLink: false }, accessCount: 1, request }],
    ['no owner', { link, accessCount: 1, request: { ...request, baloOwnerUserId: null } }],
  ])('schedules nothing for %s', (_label, input) => {
    scheduleContactLinkOpenReport(input);
    expect(mockAfter).not.toHaveBeenCalled();
  });

  it('returns synchronously (not a promise)', () => {
    expect(scheduleContactLinkOpenReport({ link, accessCount: 1, request })).toBeUndefined();
  });
});

describe('reportContactLinkOpen', () => {
  it('alerts the owner once and tracks the first open of a contact link', async () => {
    await reportContactLinkOpen({ link, accessCount: 1, request });

    expect(mockPublish).toHaveBeenCalledTimes(1);
    expect(mockPublish).toHaveBeenCalledWith('proposal.contact_opened', {
      correlationId: 'link-1',
      recipientUserId: 'owner-1',
      contactFirstName: 'Dana',
      proposalTitle: 'CRM rebuild',
      projectRequestId: 'req-1',
      relationshipId: 'rel-1',
    });
    expect(mockTrack).toHaveBeenCalledWith('proposal_contact_link_opened', {
      hours_since_sent: 4,
      open_count: 1,
      distinct_id: 'share_link-1',
    });
    expect(mockLogInfo).toHaveBeenCalledWith('Contact proposal link first opened', {
      shareLinkId: 'link-1',
    });
  });

  it('does nothing for a repeat open', async () => {
    await reportContactLinkOpen({ link, accessCount: 2, request });
    expect(mockPublish).not.toHaveBeenCalled();
    expect(mockTrack).not.toHaveBeenCalled();
  });

  it('does nothing when the increment found no row', async () => {
    await reportContactLinkOpen({ link, accessCount: undefined, request });
    expect(mockPublish).not.toHaveBeenCalled();
  });

  it('does nothing for a colleague link, even on its first open', async () => {
    await reportContactLinkOpen({
      link: { ...link, isContactLink: false },
      accessCount: 1,
      request,
    });
    expect(mockPublish).not.toHaveBeenCalled();
    expect(mockTrack).not.toHaveBeenCalled();
  });

  it('does nothing when the request has no Balo owner', async () => {
    await reportContactLinkOpen({
      link,
      accessCount: 1,
      request: { ...request, baloOwnerUserId: null },
    });
    expect(mockPublish).not.toHaveBeenCalled();
    expect(mockTrack).not.toHaveBeenCalled();
  });

  it('does not alert an owner who is deleted or lost staff access, but still tracks the open', async () => {
    mockMayAlert.mockResolvedValue(false);
    await reportContactLinkOpen({ link, accessCount: 1, request });
    expect(mockMayAlert).toHaveBeenCalledWith('owner-1');
    expect(mockPublish).not.toHaveBeenCalled();
    expect(mockTrack).toHaveBeenCalledTimes(1);
  });

  it('falls back to a neutral name when the link has no first name', async () => {
    await reportContactLinkOpen({
      link: { ...link, recipientFirstName: null },
      accessCount: 1,
      request,
    });
    expect(mockPublish).toHaveBeenCalledWith(
      'proposal.contact_opened',
      expect.objectContaining({ contactFirstName: 'Your contact' })
    );
  });

  it('never throws: a publish failure is logged and analytics is skipped', async () => {
    mockPublish.mockRejectedValue(new Error('boom'));
    await expect(reportContactLinkOpen({ link, accessCount: 1, request })).resolves.toBeUndefined();
    expect(mockLogError).toHaveBeenCalledWith(
      'Contact open alert failed',
      expect.objectContaining({ shareLinkId: 'link-1', error: 'boom' })
    );
    expect(mockTrack).not.toHaveBeenCalled();
  });
});
