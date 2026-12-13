import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  postHandover: vi.fn(),
  publish: vi.fn(),
  track: vi.fn(),
  resolveRecipients: vi.fn(),
  listAdminUserIds: vi.fn(),
  findNamesByIds: vi.fn(),
  findEmailById: vi.fn(),
  getSummaryById: vi.fn(),
  findNameById: vi.fn(),
  logWarn: vi.fn(),
  logError: vi.fn(),
}));

vi.mock('server-only', () => ({}));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('@balo/db', () => ({
  clientPartyRecipientsRepository: {
    resolveClientPartyRecipients: (...a: unknown[]) => mocks.resolveRecipients(...a),
  },
  partyMembershipsRepository: {
    listAdminUserIds: (...a: unknown[]) => mocks.listAdminUserIds(...a),
  },
  usersRepository: {
    findNamesByIds: (...a: unknown[]) => mocks.findNamesByIds(...a),
    findEmailById: (...a: unknown[]) => mocks.findEmailById(...a),
  },
  agenciesRepository: { getSummaryById: (...a: unknown[]) => mocks.getSummaryById(...a) },
  companiesRepository: { findNameById: (...a: unknown[]) => mocks.findNameById(...a) },
}));
vi.mock('@/lib/meetings/expert-handover-api-client', () => ({
  postExpertHandover: (...a: unknown[]) => mocks.postHandover(...a),
}));
vi.mock('@/lib/notifications/publish', () => ({
  publishNotificationEvent: (...a: unknown[]) => mocks.publish(...a),
}));
vi.mock('@/lib/analytics/server', () => ({
  ENGAGEMENT_SERVER_EVENTS: { EXPERT_REASSIGNED: 'engagement_expert_reassigned' },
  trackServerAndFlush: (...a: unknown[]) => mocks.track(...a),
}));
vi.mock('@/lib/authz', () => ({ CAPABILITIES: {}, hasCapability: vi.fn() }));
vi.mock('@/lib/analytics/party-members', () => ({ emitAgencyMemberDeparted: vi.fn() }));
vi.mock('@/lib/api/calendar-disconnect', () => ({ disconnectAllCalendars: vi.fn() }));
vi.mock('@/lib/logging', () => ({ log: { warn: mocks.logWarn, error: mocks.logError } }));

import { runHandoverEffects, type HandoverEffectsContext } from './handover-effects';

const NOW = new Date('2026-12-13T12:00:00Z');
const TO_USER = 'user-to';
const ACTOR = 'user-actor';

function ctx(over: Partial<HandoverEffectsContext['reassigned']> = {}, toUserId = TO_USER) {
  return {
    engagementId: 'eng-1',
    toUserId,
    actorUserId: ACTOR,
    reassigned: {
      outcome: 'reassigned' as const,
      auditEventId: 'audit-1',
      engagementType: 'case' as const,
      companyId: 'company-1',
      deliveringAgencyId: 'agency-1',
      title: 'Flow audit',
      fromExpertProfileId: 'profile-from',
      toExpertProfileId: 'profile-to',
      departedAt: new Date('2026-12-13T06:30:00Z'),
      upcomingMeetings: [
        { meetingId: 'm-late', scheduledStart: new Date('2026-12-15T12:00:00Z') },
        { meetingId: 'm-soon', scheduledStart: new Date('2026-12-13T13:30:00Z') },
      ],
      ...over,
    },
  } satisfies HandoverEffectsContext;
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  mocks.postHandover.mockResolvedValue(undefined);
  mocks.publish.mockResolvedValue(undefined);
  mocks.getSummaryById.mockResolvedValue({ name: 'Lattice' });
  mocks.findNameById.mockResolvedValue({ name: 'Northwind' });
  mocks.findNamesByIds.mockResolvedValue([{ id: TO_USER, firstName: 'Sam', lastName: 'Lee' }]);
  mocks.resolveRecipients.mockImplementation(async ({ meetingId }: { meetingId: string }) => ({
    recipientUserIds: meetingId === 'm-late' ? ['admin-1', 'booker-1'] : ['admin-1'],
  }));
  mocks.listAdminUserIds.mockResolvedValue(['admin-1', 'admin-2']);
});

describe('runHandoverEffects', () => {
  it('posts the calendar hand-off with every upcoming meeting id', async () => {
    await runHandoverEffects(ctx());

    expect(mocks.postHandover).toHaveBeenCalledWith({
      handoverAuditId: 'audit-1',
      fromExpertProfileId: 'profile-from',
      toExpertProfileId: 'profile-to',
      meetingIds: ['m-late', 'm-soon'],
    });
  });

  it('skips the calendar hand-off with no upcoming meetings', async () => {
    await runHandoverEffects(ctx({ upcomingMeetings: [] }));

    expect(mocks.postHandover).not.toHaveBeenCalled();
  });

  it('publishes the exact payload with a deduplicated client union and fractional hours', async () => {
    await runHandoverEffects(ctx());

    expect(mocks.publish).toHaveBeenCalledWith('engagement.expert_reassigned', {
      correlationId: 'audit-1',
      engagementId: 'eng-1',
      engagementType: 'case',
      title: 'Flow audit',
      agencyName: 'Lattice',
      clientCompanyName: 'Northwind',
      expertProfileId: 'profile-to',
      expertName: 'Sam Lee',
      recipientUserIds: ['admin-1', 'booker-1'],
      assignedToSelf: false,
      hoursToNextConsultation: 1.5,
      actorUserId: ACTOR,
    });
    expect(mocks.listAdminUserIds).not.toHaveBeenCalled();
  });

  it('looks up the client recipients at most four meetings at a time', async () => {
    let inFlight = 0;
    let peak = 0;
    mocks.resolveRecipients.mockImplementation(async () => {
      inFlight += 1;
      peak = Math.max(peak, inFlight);
      await Promise.resolve();
      await Promise.resolve();
      inFlight -= 1;
      return { recipientUserIds: ['admin-1'] };
    });
    const upcomingMeetings = Array.from({ length: 9 }, (_unused, index) => ({
      meetingId: `m-${index}`,
      scheduledStart: new Date('2026-12-15T12:00:00Z'),
    }));

    await runHandoverEffects(ctx({ upcomingMeetings }));

    expect(mocks.resolveRecipients).toHaveBeenCalledTimes(9);
    expect(peak).toBe(4);
  });

  it('falls back to the company admins and omits hours when nothing is upcoming', async () => {
    await runHandoverEffects(ctx({ upcomingMeetings: [] }));

    const [, payload] = mocks.publish.mock.calls[0] as [string, Record<string, unknown>];
    expect(mocks.listAdminUserIds).toHaveBeenCalledWith('company', 'company-1');
    expect(payload.recipientUserIds).toEqual(['admin-1', 'admin-2']);
    expect('hoursToNextConsultation' in payload).toBe(false);
  });

  it('marks a self-assignment and uses neutral fallbacks for missing names', async () => {
    mocks.getSummaryById.mockResolvedValue(undefined);
    mocks.findNameById.mockResolvedValue(undefined);
    mocks.findNamesByIds.mockResolvedValue([]);

    await runHandoverEffects(ctx({ title: null }, ACTOR));

    expect(mocks.publish).toHaveBeenCalledWith(
      'engagement.expert_reassigned',
      expect.objectContaining({
        assignedToSelf: true,
        title: 'this work',
        agencyName: 'Your agency',
        clientCompanyName: 'your client',
        expertName: 'A teammate',
      })
    );
  });

  it('tracks whole hours waited with the actor as distinct id', async () => {
    await runHandoverEffects(ctx());

    expect(mocks.track).toHaveBeenCalledWith('engagement_expert_reassigned', {
      engagement_type: 'case',
      hours_waiting: 5,
      assigned_to_self: false,
      distinct_id: ACTOR,
    });
  });

  it('tracks null hours when the departure time is unknown', async () => {
    await runHandoverEffects(ctx({ departedAt: null }));

    expect(mocks.track).toHaveBeenCalledWith(
      'engagement_expert_reassigned',
      expect.objectContaining({ hours_waiting: null })
    );
  });

  it('logs a calendar failure at error level without stopping the others', async () => {
    mocks.postHandover.mockRejectedValue(new Error('api 500'));

    await runHandoverEffects(ctx());

    expect(mocks.logError).toHaveBeenCalledWith(
      'Calendar hand-off after expert reassignment failed',
      expect.objectContaining({ handoverAuditId: 'audit-1', error: 'api 500' })
    );
    expect(mocks.publish).toHaveBeenCalled();
    expect(mocks.track).toHaveBeenCalled();
  });

  it('warns on a notification failure without stopping the others', async () => {
    mocks.publish.mockRejectedValue(new Error('queue down'));

    await runHandoverEffects(ctx());

    expect(mocks.logWarn).toHaveBeenCalledWith(
      'Expert reassignment notification failed',
      expect.objectContaining({ engagementId: 'eng-1', error: 'queue down' })
    );
    expect(mocks.postHandover).toHaveBeenCalled();
    expect(mocks.track).toHaveBeenCalled();
  });

  it('warns when resolving recipients fails and publishes nothing', async () => {
    mocks.resolveRecipients.mockRejectedValue('lookup failed');

    await runHandoverEffects(ctx());

    expect(mocks.publish).not.toHaveBeenCalled();
    expect(mocks.logWarn).toHaveBeenCalledWith(
      'Expert reassignment notification failed',
      expect.objectContaining({ error: 'lookup failed', stack: undefined })
    );
  });

  it('warns on an analytics failure without stopping the others', async () => {
    mocks.track.mockImplementation(() => {
      throw new Error('posthog down');
    });

    await runHandoverEffects(ctx());

    expect(mocks.logWarn).toHaveBeenCalledWith(
      'Expert reassignment analytics failed',
      expect.objectContaining({ error: 'posthog down' })
    );
    expect(mocks.postHandover).toHaveBeenCalled();
    expect(mocks.publish).toHaveBeenCalled();
  });
});
