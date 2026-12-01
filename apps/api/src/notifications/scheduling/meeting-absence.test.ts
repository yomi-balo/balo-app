import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const {
  mockMeetingFindById,
  mockListByMeeting,
  mockListRings,
  mockResolveRecipients,
  mockScheduleNotification,
  mockTrackServer,
  mockWarn,
  mockInfo,
  mockResolveSubject,
  mockFindByDedupeKey,
  mockDeliveringPartyName,
} = vi.hoisted(() => ({
  mockMeetingFindById: vi.fn(),
  mockListByMeeting: vi.fn(),
  mockListRings: vi.fn(),
  mockResolveRecipients: vi.fn(),
  mockScheduleNotification: vi.fn(),
  mockTrackServer: vi.fn(),
  mockWarn: vi.fn(),
  mockInfo: vi.fn(),
  mockResolveSubject: vi.fn(),
  mockFindByDedupeKey: vi.fn(),
  mockDeliveringPartyName: vi.fn(),
}));

vi.mock('@balo/shared/logging', () => ({
  createLogger: () => ({ debug: vi.fn(), info: mockInfo, warn: mockWarn, error: vi.fn() }),
}));
vi.mock('@balo/db', () => ({
  meetingsRepository: { findById: mockMeetingFindById },
  meetingPresenceRepository: { listByMeeting: mockListByMeeting },
  meetingRingsRepository: { listForMeeting: mockListRings },
  clientPartyRecipientsRepository: { resolveClientPartyRecipients: mockResolveRecipients },
  scheduledNotificationsRepository: { findByDedupeKey: mockFindByDedupeKey },
}));
vi.mock('@balo/analytics/server', () => ({
  trackServer: mockTrackServer,
  MEETING_SERVER_EVENTS: {
    MEETING_EXPERT_ABSENT_ALERT: 'meeting_expert_absent_alert',
    MEETING_CLIENT_ABSENT_NUDGED: 'meeting_client_absent_nudged',
  },
}));
// The fire-time party-name resolver — the recheck resolves the waiting party from stored ids.
vi.mock('../../services/meetings/delivering-party.js', () => ({
  deliveringPartyName: mockDeliveringPartyName,
}));
vi.mock('./schedule.js', () => ({ scheduleNotification: mockScheduleNotification }));
// R6F-13 — the closed-case read behind both client-nudge guards.
vi.mock('../../services/credit-session/case-billing-subject.js', () => ({
  resolveCaseBillingSubject: mockResolveSubject,
}));
// ⚠ `@balo/shared/meetings` is NOT mocked — `summarisePresence` is the shared reduction both
// guards read, and mocking it would make this file assert its own fixtures.

import {
  DEFAULT_MEETING_TIMERS,
  dailyRoomNameForMeeting,
  isMeetingVenueReady,
} from '@balo/shared/meetings';
import {
  clientAbsentKey,
  expertAbsentKey,
  meetingClientAbsentRecheck,
  meetingExpertAbsentRecheck,
  scheduleClientAbsentNudge,
  scheduleExpertAbsentAlert,
  MEETING_CLIENT_ABSENT_RECHECK,
  MEETING_EXPERT_ABSENT_RECHECK,
} from './meeting-absence.js';
import type { ScheduledNotification } from '@balo/db';

beforeEach(() => {
  mockFindByDedupeKey.mockResolvedValue([]);
  mockListRings.mockResolvedValue([]);
});

const MEETING_ID = '22222222-2222-4222-8222-222222222222';
const COMPANY_ID = '33333333-3333-4333-8333-333333333333';
const START = new Date('2026-08-14T10:00:00.000Z');
const CORRELATION_ID = 'c0000000-0000-4000-8000-000000000000';
const EXPERT_PROFILE_ID = '44444444-4444-4444-8444-444444444444';
const WAITING_PARTY = {
  expertProfileId: EXPERT_PROFILE_ID,
  deliveringAgency: { from: 'engagement', deliveringAgencyId: 'agency-1' },
} as const;

/**
 * ⚠ `attempts: 1` IS THE DEFAULT BECAUSE `claim` STAMPS `attempts + 1` IN THE SAME STATEMENT
 * THAT HANDS THE ROW TO A GUARD — so a guard never sees `0`, and `1` means "this is the first
 * time anyone has tried to send this promise".
 */
function row(payload: Record<string, unknown> = {}, attempts = 1): ScheduledNotification {
  return {
    id: 'row-1',
    attempts,
    payload: { correlationId: CORRELATION_ID, meetingId: MEETING_ID, ...payload },
  } as unknown as ScheduledNotification;
}

const MINUTE = 60_000;

/** `START + n` minutes. */
function at(minutes: number): Date {
  return new Date(START.getTime() + minutes * MINUTE);
}

const ROOM = dailyRoomNameForMeeting(MEETING_ID);

/**
 * ⚠⚠ BAL-581 — VENUE-COMPLETE BY DEFAULT, AND THAT IS THE CANARY. `meetingVenueReadyAt` needs
 * `dailyRoomName`/`joinUrl` (matching `dailyRoomNameForMeeting(id)`) AND `venueProvisionedAt`.
 * Without them this fixture reads as NOT READY and every existing "PUBLISHES" row in this file
 * would silently skip `venue_unavailable` instead. `venueProvisionedAt: at(-1440)` is "ready at
 * booking", the ordinary case every pre-BAL-581 row means.
 */
function meeting(status = 'waiting_for_participants', overrides: Record<string, unknown> = {}) {
  return {
    id: MEETING_ID,
    status,
    scheduledStart: START,
    dailyRoomName: ROOM,
    joinUrl: `https://balo.daily.co/${ROOM}`,
    createdAt: at(-1440),
    venueProvisionedAt: at(-1440),
    ...overrides,
  };
}

describe('the dedupe keys', () => {
  /** ⚠ THIS EXACT SHAPE IS THE DOCUMENTED EXAMPLE on `scheduled_notifications.dedupe_key`. */
  it('are one pending promise per meeting, per kind', () => {
    expect(expertAbsentKey(MEETING_ID)).toBe(`meeting_expert_absent:${MEETING_ID}`);
    expect(clientAbsentKey(MEETING_ID)).toBe(`meeting_client_absent:${MEETING_ID}`);
    expect(expertAbsentKey(MEETING_ID)).not.toBe(clientAbsentKey(MEETING_ID));
  });
});

describe('meetingExpertAbsentRecheck (BAL-134 §6.3)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockMeetingFindById.mockResolvedValue(meeting());
    mockListByMeeting.mockResolvedValue([]);
  });

  /** ⚠⚠ THE CANARY — if this ever goes red every other "PUBLISHES" row below it is silently
   * exercising `venue_unavailable` instead of the reason it claims to. */
  it('⚠⚠ the default fixture is venue-READY — the canary for every other row in this file', () => {
    expect(isMeetingVenueReady(meeting())).toBe(true);
  });

  it('PUBLISHES when the expert still has not joined', async () => {
    const result = await meetingExpertAbsentRecheck(row({ minutesPastStart: 5 }));

    expect(result.publish).toBe(true);
    expect(mockTrackServer).toHaveBeenCalledWith('meeting_expert_absent_alert', {
      meeting_id: MEETING_ID,
      minutes_past_start: 5,
      // ⚠ THE MEETING ID — no acting human on an alert about an absence.
      distinct_id: MEETING_ID,
    });
  });

  /**
   * ⚠⚠ `correlationId` MUST SURVIVE THE REBUILD. The dispatch tick terminally FAILS a payload
   * without one, because `publisher.publish` derives the BullMQ jobId from it — build fresh and
   * every promise of the event collapses into the single job `event--undefined`.
   */
  it('⚠⚠ SPREADS the stored payload so `correlationId` survives', async () => {
    const result = await meetingExpertAbsentRecheck(row({ minutesPastStart: 5 }));

    expect(result.publish && result.payload.correlationId).toBe(CORRELATION_ID);
  });

  /**
   * ⚠ "EVER JOINED", NOT "IS HERE NOW". An expert who joined and dropped out has been reached —
   * Balo's operational commitment is discharged by their arrival, and paging ops for a network
   * blip is how a load-bearing alert gets muted by its recipients.
   */
  it('⚠ SKIPS when the expert joined at ANY point, even if they have since left', async () => {
    mockListByMeeting.mockResolvedValue([
      { party: 'expert', joinedAt: START, leftAt: new Date(START.getTime() + 60_000) },
    ]);

    await expect(meetingExpertAbsentRecheck(row())).resolves.toEqual({
      publish: false,
      reason: 'expert_joined_before_alert',
    });
    expect(mockTrackServer).not.toHaveBeenCalled();
  });

  /**
   * BAL-581 — the alert blames the EXPERT; a room that was never ready is the
   * `meeting.unprovisioned` admin alert's meeting, not a missing expert's.
   */
  it('⚠ BAL-581 — SKIPS `venue_unavailable` for a never-provisioned meeting, no analytics either', async () => {
    mockMeetingFindById.mockResolvedValue(
      meeting('waiting_for_participants', {
        dailyRoomName: null,
        joinUrl: null,
        venueProvisionedAt: null,
      })
    );

    await expect(meetingExpertAbsentRecheck(row({ minutesPastStart: 5 }))).resolves.toEqual({
      publish: false,
      reason: 'venue_unavailable',
    });
    expect(mockTrackServer).not.toHaveBeenCalled();
  });

  /**
   * BAL-581 — a promise armed before the room existed (an older build's arm, or clock skew):
   * skip, freeing the pending slot for the next sweep tick to re-arm at the anchored instant.
   */
  describe('BAL-581 — a LATE-ready venue', () => {
    afterEach(() => {
      vi.useRealTimers();
    });

    it('⚠ SKIPS `venue_ready_late` — room ready at start+3, checked at start+5 (inside the window)', async () => {
      vi.useFakeTimers();
      vi.setSystemTime(at(5));
      mockMeetingFindById.mockResolvedValue(
        meeting('waiting_for_participants', { venueProvisionedAt: at(3) })
      );

      await expect(meetingExpertAbsentRecheck(row({ minutesPastStart: 5 }))).resolves.toEqual({
        publish: false,
        reason: 'venue_ready_late',
      });
      expect(mockTrackServer).not.toHaveBeenCalled();
    });

    it('PUBLISHES the same meeting once checked at start+8 (anchor + alert window)', async () => {
      vi.useFakeTimers();
      vi.setSystemTime(at(8));
      mockMeetingFindById.mockResolvedValue(
        meeting('waiting_for_participants', { venueProvisionedAt: at(3) })
      );

      const result = await meetingExpertAbsentRecheck(row({ minutesPastStart: 8 }));

      expect(result.publish).toBe(true);
    });
  });

  it.each(['ended', 'cancelled'])('SKIPS a %s meeting', async (status) => {
    mockMeetingFindById.mockResolvedValue(meeting(status));

    await expect(meetingExpertAbsentRecheck(row())).resolves.toEqual({
      publish: false,
      reason: 'meeting_terminal',
    });
  });

  it('SKIPS a meeting that is gone', async () => {
    mockMeetingFindById.mockResolvedValue(undefined);

    await expect(meetingExpertAbsentRecheck(row())).resolves.toEqual({
      publish: false,
      reason: 'meeting_missing',
    });
  });

  /** A row written by an older build, or hand-edited. SKIPPED — never published blind. */
  it('SKIPS a malformed payload', async () => {
    await expect(
      meetingExpertAbsentRecheck({ id: 'row-1', payload: {} } as unknown as ScheduledNotification)
    ).resolves.toEqual({ publish: false, reason: 'malformed_payload' });
  });

  /**
   * ⚠⚠ W4 — ONE PROMISE, AT MOST ONE ANALYTICS EVENT.
   *
   * The guard runs BEFORE the publish, so a throw in `publishStoredEvent` / `markPublished`
   * leaves the row `claimed`; it is re-claimed once the claim TTL lapses and this guard runs
   * again. Emitting unconditionally reported N alerts for ONE absence — contradicting
   * `packages/analytics/src/events/meeting.ts`'s own "one per meeting" statement and inflating
   * the metric ops sizes its staffing on. `claim` stamps `attempts + 1` in the statement that
   * returns the row, so `attempts > 1` is a RETRY, as a fact about this row rather than a guess.
   */
  it('⚠⚠ W4 — a RETRY still publishes but does NOT emit a second analytics event', async () => {
    const first = await meetingExpertAbsentRecheck(row({ minutesPastStart: 5 }, 1));
    expect(first.publish).toBe(true);
    expect(mockTrackServer).toHaveBeenCalledTimes(1);

    const retry = await meetingExpertAbsentRecheck(row({ minutesPastStart: 5 }, 2));

    // ⚠ THE ALERT IS STILL OWED — the skip is on the METRIC, never on the delivery.
    expect(retry.publish).toBe(true);
    expect(mockTrackServer).toHaveBeenCalledTimes(1);
  });

  it('degrades a non-numeric minutesPastStart to 0 rather than emitting NaN', async () => {
    await meetingExpertAbsentRecheck(row({ minutesPastStart: 'soon' }));

    expect(mockTrackServer).toHaveBeenCalledWith(
      'meeting_expert_absent_alert',
      expect.objectContaining({ minutes_past_start: 0 })
    );
  });
});

describe('meetingClientAbsentRecheck (BAL-134 §6.3)', () => {
  const EXPERT_WAITING = [{ party: 'expert', joinedAt: START, leftAt: null }];

  beforeEach(() => {
    vi.clearAllMocks();
    mockMeetingFindById.mockResolvedValue(meeting());
    mockListByMeeting.mockResolvedValue(EXPERT_WAITING);
    mockResolveRecipients.mockResolvedValue({
      recipientUserIds: ['user-a', 'user-b'],
      includedBookingMember: false,
      bookerAddedBeyondAdmins: false,
    });
    // An ACTIVE case by default — nothing was closed.
    mockResolveSubject.mockResolvedValue({ isActive: true, closedAt: null });
  });

  it('PUBLISHES when the expert is still waiting alone', async () => {
    const result = await meetingClientAbsentRecheck(row({ companyId: COMPANY_ID }));

    expect(result.publish).toBe(true);
    expect(result.publish && result.payload.correlationId).toBe(CORRELATION_ID);
  });

  describe('the waiting party is resolved at fire time, never stored', () => {
    it('publishes the delivering agency name resolved from the stored ids', async () => {
      mockDeliveringPartyName.mockResolvedValue('CloudPeak');

      const result = await meetingClientAbsentRecheck(
        row({ companyId: COMPANY_ID, waitingPartyName: null, waitingParty: WAITING_PARTY })
      );

      expect(mockDeliveringPartyName).toHaveBeenCalledWith(WAITING_PARTY);
      expect(result.publish && result.payload.waitingPartyName).toBe('CloudPeak');
    });

    it("publishes an independent expert's own name for an expert_profile source", async () => {
      const independent = {
        expertProfileId: EXPERT_PROFILE_ID,
        deliveringAgency: { from: 'expert_profile' },
      };
      mockDeliveringPartyName.mockResolvedValue('Sam Rivera');

      const result = await meetingClientAbsentRecheck(
        row({ companyId: COMPANY_ID, waitingPartyName: null, waitingParty: independent })
      );

      expect(mockDeliveringPartyName).toHaveBeenCalledWith(independent);
      expect(result.publish && result.payload.waitingPartyName).toBe('Sam Rivera');
    });

    it('publishes null — party-neutral copy — when the party has no name', async () => {
      mockDeliveringPartyName.mockResolvedValue(null);

      const result = await meetingClientAbsentRecheck(
        row({ companyId: COMPANY_ID, waitingPartyName: null, waitingParty: WAITING_PARTY })
      );

      expect(result.publish && result.payload.waitingPartyName).toBeNull();
    });

    it('falls back to a legacy stored waitingPartyName when the row has no waitingParty', async () => {
      const result = await meetingClientAbsentRecheck(
        row({ companyId: COMPANY_ID, waitingPartyName: 'CloudPeak' })
      );

      expect(mockDeliveringPartyName).not.toHaveBeenCalled();
      expect(result.publish && result.payload.waitingPartyName).toBe('CloudPeak');
    });

    it('publishes null when the row stores neither a party nor a name', async () => {
      const result = await meetingClientAbsentRecheck(row({ companyId: COMPANY_ID }));

      expect(result.publish && result.payload.waitingPartyName).toBeNull();
    });

    it.each([
      ['a non-object', 'CloudPeak'],
      [
        'an unknown agency source',
        { expertProfileId: EXPERT_PROFILE_ID, deliveringAgency: { from: 'x' } },
      ],
      ['a missing agency source', { expertProfileId: EXPERT_PROFILE_ID }],
      [
        'a non-string profile id',
        { expertProfileId: 7, deliveringAgency: { from: 'expert_profile' } },
      ],
      [
        'a non-string engagement pin',
        { expertProfileId: null, deliveringAgency: { from: 'engagement', deliveringAgencyId: 7 } },
      ],
    ])('warns and publishes null for a malformed waitingParty (%s)', async (_label, bad) => {
      const result = await meetingClientAbsentRecheck(
        row({ companyId: COMPANY_ID, waitingPartyName: 'CloudPeak', waitingParty: bad })
      );

      expect(mockDeliveringPartyName).not.toHaveBeenCalled();
      expect(mockWarn).toHaveBeenCalledWith({ meetingId: MEETING_ID }, expect.any(String));
      expect(result.publish && result.payload.waitingPartyName).toBeNull();
    });

    it('accepts a null expertProfileId and a null engagement pin', async () => {
      const noProfile = {
        expertProfileId: null,
        deliveringAgency: { from: 'engagement', deliveringAgencyId: null },
      };
      mockDeliveringPartyName.mockResolvedValue(null);

      await meetingClientAbsentRecheck(
        row({ companyId: COMPANY_ID, waitingPartyName: null, waitingParty: noProfile })
      );

      expect(mockDeliveringPartyName).toHaveBeenCalledWith(noProfile);
    });
  });

  describe('an unanswered in-place ring leaves no attendance behind', () => {
    const CALL_NOW_ATTEMPT_PRESENCE = [
      { party: 'client', joinedAt: at(-30), leftAt: at(-28) },
      { party: 'expert', joinedAt: START, leftAt: null },
    ];

    it('still nudges when the client only joined during an unanswered in-place ring', async () => {
      mockListRings.mockResolvedValue([
        {
          placement: 'in_place',
          status: 'unanswered',
          createdAt: at(-30),
          expiresAt: at(-29),
          endedAt: at(-29),
        },
      ]);
      mockListByMeeting.mockResolvedValue(CALL_NOW_ATTEMPT_PRESENCE);

      const result = await meetingClientAbsentRecheck(row({ companyId: COMPANY_ID }));

      expect(result.publish).toBe(true);
    });

    it('skips client_joined_before_nudge when no ring explains that presence', async () => {
      mockListByMeeting.mockResolvedValue(CALL_NOW_ATTEMPT_PRESENCE);

      expect(await meetingClientAbsentRecheck(row({ companyId: COMPANY_ID }))).toEqual({
        publish: false,
        reason: 'client_joined_before_nudge',
      });
    });
  });

  /**
   * ⚠ THE RECIPIENT LIST IS **REBUILT** FROM LIVE STATE, never inherited. An admin who left
   * the company between schedule and fire must not be nudged, and one who joined should be.
   */
  it('⚠ REBUILDS recipientUserIds from the live resolver, discarding the stored value', async () => {
    const result = await meetingClientAbsentRecheck(
      row({ companyId: COMPANY_ID, recipientUserIds: ['stale-user'] })
    );

    expect(result.publish && result.payload.recipientUserIds).toEqual(['user-a', 'user-b']);
    expect(mockResolveRecipients).toHaveBeenCalledWith({
      meetingId: MEETING_ID,
      companyId: COMPANY_ID,
    });
  });

  describe('⚠ meeting_client_absent_nudged emission', () => {
    it("emits once, with the resolver's count and booker flag, on the first publish attempt", async () => {
      mockResolveRecipients.mockResolvedValue({
        recipientUserIds: ['user-a', 'user-b', 'booker'],
        includedBookingMember: true,
        bookerAddedBeyondAdmins: true,
      });

      const result = await meetingClientAbsentRecheck(row({ companyId: COMPANY_ID }, 1));

      expect(result.publish).toBe(true);
      expect(mockTrackServer).toHaveBeenCalledTimes(1);
      expect(mockTrackServer).toHaveBeenCalledWith('meeting_client_absent_nudged', {
        meeting_id: MEETING_ID,
        recipient_count: 3,
        included_booking_member: true,
        booker_added_beyond_admins: true,
        distinct_id: MEETING_ID,
      });
    });

    it('emits booker_added_beyond_admins false when the booker is an admin already in the set', async () => {
      mockResolveRecipients.mockResolvedValue({
        recipientUserIds: ['user-a', 'user-b'],
        includedBookingMember: true,
        bookerAddedBeyondAdmins: false,
      });

      await meetingClientAbsentRecheck(row({ companyId: COMPANY_ID }, 1));

      expect(mockTrackServer).toHaveBeenCalledWith(
        'meeting_client_absent_nudged',
        expect.objectContaining({
          included_booking_member: true,
          booker_added_beyond_admins: false,
        })
      );
    });

    it('does not emit again on a re-claimed attempt (attempts > 1), though it still publishes', async () => {
      const result = await meetingClientAbsentRecheck(row({ companyId: COMPANY_ID }, 2));

      expect(result.publish).toBe(true);
      expect(mockTrackServer).not.toHaveBeenCalled();
    });

    it('does not emit when the guard skips', async () => {
      mockResolveRecipients.mockResolvedValue({
        recipientUserIds: [],
        includedBookingMember: false,
      });

      await meetingClientAbsentRecheck(row({ companyId: COMPANY_ID }));

      expect(mockTrackServer).not.toHaveBeenCalled();
    });
  });

  it('SKIPS when a client-side participant arrived', async () => {
    mockListByMeeting.mockResolvedValue([
      ...EXPERT_WAITING,
      { party: 'client', joinedAt: START, leftAt: null },
    ]);

    await expect(meetingClientAbsentRecheck(row({ companyId: COMPANY_ID }))).resolves.toEqual({
      publish: false,
      reason: 'client_joined_before_nudge',
    });
    expect(mockTrackServer).not.toHaveBeenCalled();
  });

  /**
   * ⚠⚠ THE CASE CANCELLATION ALONE CANNOT COVER. Nothing about the EXPERT leaving triggers a
   * cancel of the CLIENT's nudge — and nudging somebody to join a room with nobody in it would
   * be worse than silence. Only a fire-time recheck can see this.
   */
  it('⚠⚠ SKIPS when the EXPERT has left — nothing cancels this, only the recheck sees it', async () => {
    mockListByMeeting.mockResolvedValue([
      { party: 'expert', joinedAt: START, leftAt: new Date(START.getTime() + 120_000) },
    ]);

    await expect(meetingClientAbsentRecheck(row({ companyId: COMPANY_ID }))).resolves.toEqual({
      publish: false,
      reason: 'expert_left_before_nudge',
    });
  });

  it('SKIPS a terminal meeting and a missing one', async () => {
    mockMeetingFindById.mockResolvedValue(meeting('ended'));
    await expect(meetingClientAbsentRecheck(row({ companyId: COMPANY_ID }))).resolves.toEqual({
      publish: false,
      reason: 'meeting_terminal',
    });

    mockMeetingFindById.mockResolvedValue(undefined);
    await expect(meetingClientAbsentRecheck(row({ companyId: COMPANY_ID }))).resolves.toEqual({
      publish: false,
      reason: 'meeting_missing',
    });
  });

  it('SKIPS a malformed payload', async () => {
    await expect(
      meetingClientAbsentRecheck({ id: 'r', payload: {} } as unknown as ScheduledNotification)
    ).resolves.toEqual({ publish: false, reason: 'malformed_payload' });
  });

  /**
   * ⚠⚠ RE-DECIDED (W5). This row used to assert `publish: true` with an EMPTY recipient list —
   * i.e. the guard logged "publishing the client nudge", delivered NOTHING (both channels fan
   * out from `recipientUserIds`), and the dispatch tick then marked the row terminal
   * `published`. A promise recorded as KEPT that reached nobody is the worst possible shape: it
   * is silent, and in the one table anybody would check it is indistinguishable from a nudge
   * that actually arrived. The same function already `markSkipped`s a missing `meetingId`; a
   * missing `companyId` is the same class of defect and now gets the same treatment.
   */
  it('⚠⚠ RE-DECIDED — a payload with NO company is `malformed_payload`, not an empty publish', async () => {
    await expect(meetingClientAbsentRecheck(row())).resolves.toEqual({
      publish: false,
      reason: 'malformed_payload',
    });
    expect(mockResolveRecipients).not.toHaveBeenCalled();
  });

  it('⚠ a BLANK company id is treated the same as a missing one', async () => {
    await expect(meetingClientAbsentRecheck(row({ companyId: '' }))).resolves.toEqual({
      publish: false,
      reason: 'malformed_payload',
    });
  });

  /** ⚠ SAME REASONING ONE STEP LATER: a resolved list of nobody is a skip, not a send. */
  it('⚠ SKIPS when the owning company has no live recipient', async () => {
    mockResolveRecipients.mockResolvedValue({ recipientUserIds: [], includedBookingMember: false });

    await expect(meetingClientAbsentRecheck(row({ companyId: COMPANY_ID }))).resolves.toEqual({
      publish: false,
      reason: 'no_recipients',
    });
    expect(mockWarn).toHaveBeenCalledWith(
      expect.objectContaining({ meetingId: MEETING_ID, companyId: COMPANY_ID }),
      expect.stringContaining('reached nobody')
    );
  });
});

describe('R6F-13 / D17.5 — the client nudge is skipped whenever the case is no longer active (fire-time recheck)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockMeetingFindById.mockResolvedValue(meeting());
    mockListByMeeting.mockResolvedValue([{ party: 'expert', joinedAt: at(0), leftAt: null }]);
    mockResolveRecipients.mockResolvedValue({
      recipientUserIds: ['user-a'],
      includedBookingMember: false,
    });
  });

  it.each([
    ['closed a day before the start', new Date(START.getTime() - 86_400_000)],
    ['closed one millisecond before the start', new Date(START.getTime() - 1)],
    ['closed EXACTLY at the start', START],
    [
      'closed AFTER the start (D17.5 widens past "the floor is owed")',
      new Date(START.getTime() + 60_000),
    ],
    ['with no close instant recorded', null],
  ])('⚠⚠ case %s ⇒ SKIPPED `case_closed`, no recipients read', async (_l, closedAt) => {
    mockResolveSubject.mockResolvedValue({ isActive: false, closedAt });

    const result = await meetingClientAbsentRecheck(row({ companyId: COMPANY_ID }));

    expect(result).toEqual({ publish: false, reason: 'case_closed' });
    expect(mockResolveSubject).toHaveBeenCalledWith(MEETING_ID, { requireActive: false });
    expect(mockResolveRecipients).not.toHaveBeenCalled();
  });

  it('an ACTIVE case is nudged, and a meeting that is not a Case (no subject) is unaffected', async () => {
    mockResolveSubject.mockResolvedValue({ isActive: true, closedAt: null });
    expect((await meetingClientAbsentRecheck(row({ companyId: COMPANY_ID }))).publish).toBe(true);
    mockResolveSubject.mockResolvedValue(undefined);
    expect((await meetingClientAbsentRecheck(row({ companyId: COMPANY_ID }))).publish).toBe(true);
  });

  it('a failing closure read is logged and the nudge PROCEEDS — suppression is only ever on evidence', async () => {
    mockResolveSubject.mockRejectedValue(new Error('db down'));
    const result = await meetingClientAbsentRecheck(row({ companyId: COMPANY_ID }));
    expect(result.publish).toBe(true);
    expect(mockWarn).toHaveBeenCalledWith(
      expect.objectContaining({ meetingId: MEETING_ID, error: 'db down' }),
      expect.stringContaining('Case-closure read failed')
    );
  });

  it('the closure is read only AFTER the cheap presence checks — a client who already came never costs a read', async () => {
    mockListByMeeting.mockResolvedValue([
      { party: 'expert', joinedAt: at(0), leftAt: null },
      { party: 'client', joinedAt: at(1), leftAt: null },
    ]);
    await meetingClientAbsentRecheck(row({ companyId: COMPANY_ID }));
    expect(mockResolveSubject).not.toHaveBeenCalled();
  });
});

describe('the two schedulers (§6.1)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockScheduleNotification.mockResolvedValue({ outcome: 'scheduled' });
    mockResolveSubject.mockResolvedValue({ isActive: true, closedAt: null });
  });

  it('⚠⚠ R6F-13 — does NOT arm the client nudge for a case closed before the start (and logs why)', async () => {
    mockResolveSubject.mockResolvedValue({
      isActive: false,
      closedAt: new Date(START.getTime() - 1),
    });

    await scheduleClientAbsentNudge({
      meetingId: MEETING_ID,
      companyId: COMPANY_ID,
      scheduledStart: START,
      clockStart: START,
      waitingParty: WAITING_PARTY,
      timers: DEFAULT_MEETING_TIMERS,
    });

    expect(mockScheduleNotification).not.toHaveBeenCalled();
    expect(mockInfo).toHaveBeenCalledWith(
      { meetingId: MEETING_ID },
      expect.stringContaining('not armed')
    );
  });

  it('D17.5 — also does NOT arm the client nudge for a case closed AFTER the start; the expert-absent alert is never gated on it', async () => {
    mockResolveSubject.mockResolvedValue({
      isActive: false,
      closedAt: new Date(START.getTime() + 60_000),
    });
    await scheduleClientAbsentNudge({
      meetingId: MEETING_ID,
      companyId: COMPANY_ID,
      scheduledStart: START,
      clockStart: START,
      waitingParty: WAITING_PARTY,
      timers: DEFAULT_MEETING_TIMERS,
    });
    expect(mockScheduleNotification).not.toHaveBeenCalled();

    mockScheduleNotification.mockClear();
    mockResolveSubject.mockResolvedValue({ isActive: false, closedAt: null });
    await scheduleExpertAbsentAlert({
      meetingId: MEETING_ID,
      scheduledStart: START,
      absenceAnchor: START,
      contextType: 'case',
      timers: DEFAULT_MEETING_TIMERS,
    });
    expect(mockScheduleNotification).toHaveBeenCalledTimes(1);
  });

  it('arms the ops alert at scheduled_start + EXPERT_ABSENT_ALERT_MS, with its recheck', async () => {
    await scheduleExpertAbsentAlert({
      meetingId: MEETING_ID,
      scheduledStart: START,
      // ⚠ BAL-581 — the venue was ready before the start, so the anchor equals `scheduledStart`
      // and the fire time is unchanged from before this ticket.
      absenceAnchor: START,
      contextType: 'case',
      timers: DEFAULT_MEETING_TIMERS,
    });

    const [event, payload, options] = mockScheduleNotification.mock.calls[0] as [
      string,
      Record<string, unknown>,
      Record<string, unknown>,
    ];
    expect(event).toBe('meeting.expert_absent');
    expect(payload).toMatchObject({
      meetingId: MEETING_ID,
      minutesPastStart: 5,
      contextType: 'case',
    });
    expect(options).toEqual({
      key: expertAbsentKey(MEETING_ID),
      at: new Date(START.getTime() + DEFAULT_MEETING_TIMERS.expertAbsentAlertMs),
      mode: 'first_wins',
      recheck: MEETING_EXPERT_ABSENT_RECHECK,
    });
  });

  /**
   * BAL-581 — a LATE anchor shifts BOTH the fire time and `minutesPastStart` together, so the
   * ops email's "N minutes after the scheduled start" sentence stays literally true.
   */
  it('⚠ BAL-581 — a LATE anchor (a repaired venue) shifts scheduledFor AND minutesPastStart together', async () => {
    await scheduleExpertAbsentAlert({
      meetingId: MEETING_ID,
      scheduledStart: START,
      absenceAnchor: at(3),
      contextType: 'case',
      timers: DEFAULT_MEETING_TIMERS,
    });

    const [, payload, options] = mockScheduleNotification.mock.calls[0] as [
      string,
      Record<string, unknown>,
      Record<string, unknown>,
    ];
    // anchor at(3) + the 5-minute alert window = at(8), NOT at(5).
    expect(payload).toMatchObject({ minutesPastStart: 8 });
    expect(options.at).toEqual(at(8));
  });

  /**
   * ⚠ ANCHORED ON THE EXPERT-PRESENT CLOCK START, NOT ON `scheduled_start`. An expert who joins
   * at 10:05 has been waiting five minutes at 10:10, not ten — which is the whole reason
   * `CLIENT_ABSENT_NUDGE_MS` is a separate constant despite sharing a default.
   */
  it('⚠ arms the client nudge on the EXPERT-PRESENT clock start, not the scheduled start', async () => {
    const clockStart = new Date(START.getTime() + 5 * 60_000);

    await scheduleClientAbsentNudge({
      meetingId: MEETING_ID,
      companyId: COMPANY_ID,
      scheduledStart: START,
      clockStart,
      waitingParty: WAITING_PARTY,
      timers: DEFAULT_MEETING_TIMERS,
    });

    const [event, payload, options] = mockScheduleNotification.mock.calls[0] as [
      string,
      Record<string, unknown>,
      Record<string, unknown>,
    ];
    expect(event).toBe('meeting.client_absent');
    expect(payload).toMatchObject({
      companyId: COMPANY_ID,
      waitingParty: WAITING_PARTY,
      waitingPartyName: null,
    });
    // ⚠ THE ANCHOR: 10:05 + 5min = 10:10, NOT 10:05.
    expect(options.at).toEqual(new Date(clockStart.getTime() + 300_000));
    expect(options.recheck).toBe(MEETING_CLIENT_ABSENT_RECHECK);
  });

  /**
   * ⚠⚠ A FRESH uuid PER PROMISE, NEVER THE MEETING ID. `publisher.publish` mints
   * `jobId = buildJobId(event, correlationId)` (BAL-531) and the shared queue retains completed
   * jobs `{ count: 100 }`, so a value stable per meeting forever would silently collide with its
   * own earlier send while the row is still marked `published`. That is BAL-424's documented defect.
   */
  it('⚠⚠ mints a FRESH correlationId per promise — never the meeting id', async () => {
    await scheduleExpertAbsentAlert({
      meetingId: MEETING_ID,
      scheduledStart: START,
      absenceAnchor: START,
      contextType: 'case',
      timers: DEFAULT_MEETING_TIMERS,
    });
    await scheduleExpertAbsentAlert({
      meetingId: MEETING_ID,
      scheduledStart: START,
      absenceAnchor: START,
      contextType: 'case',
      timers: DEFAULT_MEETING_TIMERS,
    });

    const first = (mockScheduleNotification.mock.calls[0]?.[1] as Record<string, unknown>)
      .correlationId;
    const second = (mockScheduleNotification.mock.calls[1]?.[1] as Record<string, unknown>)
      .correlationId;

    expect(first).not.toBe(MEETING_ID);
    expect(first).not.toBe(second);
  });

  /** The client nudge seeds an EMPTY recipient list — the guard rebuilds it at fire time. */
  it('seeds recipientUserIds empty — the stored value never sends', async () => {
    await scheduleClientAbsentNudge({
      meetingId: MEETING_ID,
      companyId: COMPANY_ID,
      scheduledStart: START,
      clockStart: START,
      waitingParty: WAITING_PARTY,
      timers: DEFAULT_MEETING_TIMERS,
    });

    const payload = mockScheduleNotification.mock.calls[0]?.[1] as Record<string, unknown>;
    expect(payload.recipientUserIds).toEqual([]);
  });

  /**
   * ⚠ `first_wins` IS WHAT MAKES A PER-MINUTE SWEEP CHEAP. The second tick's call answers
   * `already_pending` and writes nothing; `replace_pending` would push the fire time out on
   * every tick and the alert would never fire at all.
   */
  it('⚠ both promises use `first_wins`, so repeated ticks are a no-op', async () => {
    await scheduleExpertAbsentAlert({
      meetingId: MEETING_ID,
      scheduledStart: START,
      absenceAnchor: START,
      contextType: 'case',
      timers: DEFAULT_MEETING_TIMERS,
    });
    await scheduleClientAbsentNudge({
      meetingId: MEETING_ID,
      companyId: COMPANY_ID,
      scheduledStart: START,
      clockStart: START,
      waitingParty: WAITING_PARTY,
      timers: DEFAULT_MEETING_TIMERS,
    });

    for (const call of mockScheduleNotification.mock.calls) {
      expect((call[2] as Record<string, unknown>).mode).toBe('first_wins');
    }
  });
});

/**
 * ⚠⚠ BAL-410 (orchestrator D3) — CANCELLING A MEETING CANCELS NOTHING IN THE QUEUE, AND IT DOES
 * NOT HAVE TO. THIS IS THE WHOLE DELIVERABLE FOR FAN-OUT STEP 6.
 *
 * The ticket lists "cancel queued BullMQ reminder jobs" as a cancellation step. D3 re-scoped it
 * to a TEST rather than a call, for three independent reasons, and this block is that test:
 *
 *   1. ADR-1047 Decision 11 is explicit that the scheduled-notification cancel seam "never gets
 *      an HTTP route, ever" — pinned by `scheduled-notifications-api-only.test.ts`. BAL-410's
 *      cancel is an HTTP route, so it structurally cannot reach one.
 *   2. Nothing is ARMED on a merely-booked meeting. Both absence promises are armed by the
 *      lifecycle sweep once the meeting is live, so a meeting cancelled while `scheduled` has no
 *      pending row to void in the first place.
 *   3. For the case that CAN arise — armed while live, then cancelled — the fire-time recheck
 *      already self-skips on a terminal meeting. That is what these two cases pin: NOT that a
 *      cancel call happened, but that no promise fires for a cancelled meeting.
 *
 * `reschedule-proposal.test.ts` pins the equivalent for the proposal reminder; this is the same
 * property for the two absence promises. ⚠ Deliberately NO assertion that any queue removal or
 * `notificationEvents.cancel` was invoked — adding one would be asserting a call this design
 * says must never exist.
 */
describe('BAL-410 D3 — an armed promise self-skips once its meeting is CANCELLED', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockListByMeeting.mockResolvedValue([]);
    mockResolveRecipients.mockResolvedValue({
      recipientUserIds: ['user-a'],
      includedBookingMember: false,
    });
  });

  it('the EXPERT-absent alert, armed on a LIVE meeting, skips once it is cancelled at fire time', async () => {
    // Arm-time reality: the meeting was live and the expert had not joined, so the promise was
    // legitimately armed and is sitting in `scheduled_notifications`.
    mockMeetingFindById.mockResolvedValue(meeting('waiting_for_participants'));
    const armed = await meetingExpertAbsentRecheck(row({ minutesPastStart: 5 }));
    expect(armed.publish).toBe(true);

    // Fire-time reality: BAL-410 cancelled it in between. The recheck re-reads the meeting and
    // refuses — no ops page for a call nobody was waiting for.
    vi.clearAllMocks();
    mockMeetingFindById.mockResolvedValue(meeting('cancelled'));

    await expect(meetingExpertAbsentRecheck(row({ minutesPastStart: 5 }))).resolves.toEqual({
      publish: false,
      reason: 'meeting_terminal',
    });
    // …and no analytics event either: a cancelled meeting is not an absence.
    expect(mockTrackServer).not.toHaveBeenCalled();
  });

  it('the CLIENT-absent nudge, armed on a LIVE meeting, skips once it is cancelled at fire time', async () => {
    mockMeetingFindById.mockResolvedValue(meeting('waiting_for_participants'));
    mockListByMeeting.mockResolvedValue([{ party: 'expert', joinedAt: START, leftAt: null }]);
    const armed = await meetingClientAbsentRecheck(row({ companyId: COMPANY_ID }));
    expect(armed.publish).toBe(true);

    vi.clearAllMocks();
    mockMeetingFindById.mockResolvedValue(meeting('cancelled'));
    mockListByMeeting.mockResolvedValue([{ party: 'expert', joinedAt: START, leftAt: null }]);

    await expect(meetingClientAbsentRecheck(row({ companyId: COMPANY_ID }))).resolves.toEqual({
      publish: false,
      reason: 'meeting_terminal',
    });
    // ⚠ AND THE MEMBERSHIP READ NEVER RUNS — the terminal check short-circuits before it, so a
    // cancelled meeting costs no recipient resolution at all.
    expect(mockResolveRecipients).not.toHaveBeenCalled();
  });
});

/**
 * ⚠⚠ BAL-654 — THE RE-ARM DEFECT. The dedupe key folds only onto PENDING rows, so
 * once a promise has fired the next sweep tick's `first_wins` call schedules a fresh one, and the
 * nudge / ops alert re-fired every minute while its condition held. An arm site must therefore
 * read the key's history and arm nothing once it is DECIDED, and the recheck must skip a second
 * promise whose sibling already decided.
 */
describe('BAL-134 promises are decided ONCE per meeting', () => {
  const sibling = (status: string, skipReason: string | null = null): ScheduledNotification =>
    ({ id: 'row-0', status, skipReason }) as unknown as ScheduledNotification;

  const expertInput = {
    meetingId: MEETING_ID,
    scheduledStart: START,
    absenceAnchor: START,
    contextType: 'case',
    timers: DEFAULT_MEETING_TIMERS,
  };
  const clientInput = {
    meetingId: MEETING_ID,
    companyId: COMPANY_ID,
    scheduledStart: START,
    clockStart: START,
    waitingParty: WAITING_PARTY,
    timers: DEFAULT_MEETING_TIMERS,
  };

  beforeEach(() => {
    vi.clearAllMocks();
    mockFindByDedupeKey.mockResolvedValue([]);
    mockScheduleNotification.mockResolvedValue({ outcome: 'scheduled' });
    mockResolveSubject.mockResolvedValue({ isActive: true, closedAt: null });
    mockMeetingFindById.mockResolvedValue(meeting());
  });

  it('⚠ a FAILED ops alert is re-armed — one failed delivery must not silence it for good', async () => {
    mockFindByDedupeKey.mockResolvedValue([sibling('failed')]);

    await scheduleExpertAbsentAlert(expertInput);

    expect(mockScheduleNotification).toHaveBeenCalledOnce();
  });

  it.each(['published', 'claimed'])(
    'the ops alert is NOT re-armed once a %s row exists for its key',
    async (status) => {
      mockFindByDedupeKey.mockResolvedValue([sibling(status)]);

      await scheduleExpertAbsentAlert(expertInput);

      expect(mockFindByDedupeKey).toHaveBeenCalledWith(expertAbsentKey(MEETING_ID));
      expect(mockScheduleNotification).not.toHaveBeenCalled();
    }
  );

  it.each(['published', 'claimed', 'failed'])(
    'the client nudge is NOT re-armed once a %s row exists for its key',
    async (status) => {
      mockFindByDedupeKey.mockResolvedValue([sibling(status)]);

      await scheduleClientAbsentNudge(clientInput);

      expect(mockFindByDedupeKey).toHaveBeenCalledWith(clientAbsentKey(MEETING_ID));
      expect(mockScheduleNotification).not.toHaveBeenCalled();
    }
  );

  it('the ops alert re-arms after a venue skip, and not after a final skip', async () => {
    mockFindByDedupeKey.mockResolvedValue([sibling('skipped', 'venue_unavailable')]);
    await scheduleExpertAbsentAlert(expertInput);
    expect(mockScheduleNotification).toHaveBeenCalledOnce();

    mockScheduleNotification.mockClear();
    mockFindByDedupeKey.mockResolvedValue([sibling('skipped', 'expert_joined_before_alert')]);
    await scheduleExpertAbsentAlert(expertInput);
    expect(mockScheduleNotification).not.toHaveBeenCalled();
  });

  it('the client nudge re-arms after the expert left, and not after a final skip', async () => {
    mockFindByDedupeKey.mockResolvedValue([sibling('skipped', 'expert_left_before_nudge')]);
    await scheduleClientAbsentNudge(clientInput);
    expect(mockScheduleNotification).toHaveBeenCalledOnce();

    mockScheduleNotification.mockClear();
    mockFindByDedupeKey.mockResolvedValue([sibling('skipped', 'client_joined_before_nudge')]);
    await scheduleClientAbsentNudge(clientInput);
    expect(mockScheduleNotification).not.toHaveBeenCalled();
  });

  it('a pending or cancelled history does not block arming', async () => {
    mockFindByDedupeKey.mockResolvedValue([sibling('pending'), sibling('cancelled')]);

    await scheduleExpertAbsentAlert(expertInput);

    expect(mockScheduleNotification).toHaveBeenCalledOnce();
  });

  it('the expert-absent recheck skips `already_decided` when a sibling published, ignoring its own row', async () => {
    mockListByMeeting.mockResolvedValue([]);
    mockFindByDedupeKey.mockResolvedValue([
      { id: 'row-1', status: 'claimed', skipReason: null },
      sibling('published'),
    ]);

    const result = await meetingExpertAbsentRecheck(row({ minutesPastStart: 5 }));

    expect(result).toEqual({ publish: false, reason: 'already_decided' });
    expect(mockTrackServer).not.toHaveBeenCalled();
  });

  it('the expert-absent recheck publishes when only its own claimed row is in the history', async () => {
    mockListByMeeting.mockResolvedValue([]);
    mockFindByDedupeKey.mockResolvedValue([{ id: 'row-1', status: 'claimed', skipReason: null }]);

    const result = await meetingExpertAbsentRecheck(row({ minutesPastStart: 5 }));

    expect(result.publish).toBe(true);
  });

  it('the expert-absent recheck is not blocked by a FAILED sibling', async () => {
    mockListByMeeting.mockResolvedValue([]);
    mockFindByDedupeKey.mockResolvedValue([sibling('failed')]);

    const result = await meetingExpertAbsentRecheck(row({ minutesPastStart: 5 }));

    expect(result.publish).toBe(true);
  });

  it('the client-absent recheck skips `already_decided` when a sibling published', async () => {
    mockListByMeeting.mockResolvedValue([{ party: 'expert', joinedAt: START, leftAt: null }]);
    mockFindByDedupeKey.mockResolvedValue([sibling('published')]);

    const result = await meetingClientAbsentRecheck(row({ companyId: COMPANY_ID }));

    expect(result).toEqual({ publish: false, reason: 'already_decided' });
    expect(mockResolveRecipients).not.toHaveBeenCalled();
  });

  it('the client-absent recheck publishes when the history is a rearmable skip', async () => {
    mockListByMeeting.mockResolvedValue([{ party: 'expert', joinedAt: START, leftAt: null }]);
    mockResolveRecipients.mockResolvedValue({
      recipientUserIds: ['user-a'],
      includedBookingMember: false,
      bookerAddedBeyondAdmins: false,
    });
    mockFindByDedupeKey.mockResolvedValue([sibling('skipped', 'expert_left_before_nudge')]);

    const result = await meetingClientAbsentRecheck(row({ companyId: COMPANY_ID }));

    expect(result.publish).toBe(true);
  });
});
