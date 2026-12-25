import { CALENDAR_SERVER_EVENTS, trackServer } from '@balo/analytics/server';
import { findProjectionForMeeting } from '@balo/db';
import { createLogger } from '@balo/shared/logging';
import { notificationEvents } from '../../notifications/publisher.js';
import { raiseAdminAlert } from '../admin-alerts/raise.js';
import { deliveringExpertUserId } from '../meetings/delivering-party.js';

const log = createLogger('calendar-drift-report');

/** An alert is raised when the call starts inside this window. */
const NEAR_START_MS = 2 * 60 * 60 * 1000;

export type CalendarDriftAction = 'moved' | 'resized' | 'deleted';
export type CalendarDriftReportOutcome = 'restored' | 'restore_failed';

export interface ReportCalendarDriftInput {
  readonly expertProfileId: string;
  readonly meetingId: string;
  readonly action: CalendarDriftAction;
  readonly outcome: CalendarDriftReportOutcome;
  readonly contextType: string;
  readonly scheduledStart: Date;
  readonly firstPingAt: number;
  readonly managePath: string;
  readonly now: Date;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * The user to email: the MEETING's delivering expert, and only while that is still the calendar
 * owner this check ran for. A meeting handed to another expert since the check began yields
 * `null`, so a former expert is never told about a call that is no longer theirs.
 */
async function resolveRecipientUserId(
  meetingId: string,
  calendarOwnerProfileId: string
): Promise<string | null> {
  try {
    const projection = await findProjectionForMeeting(meetingId);
    if (projection?.expertProfileId !== calendarOwnerProfileId) return null;
    return await deliveringExpertUserId(projection.expertProfileId);
  } catch (error: unknown) {
    log.error({ meetingId, error: errorMessage(error) }, 'Drift report recipient lookup failed');
    return null;
  }
}

async function resolveUserId(expertProfileId: string): Promise<string | null> {
  try {
    return await deliveringExpertUserId(expertProfileId);
  } catch (error: unknown) {
    log.error({ expertProfileId, error: errorMessage(error) }, 'Drift report user lookup failed');
    return null;
  }
}

export interface NearStartDriftAlertInput {
  readonly expertProfileId: string;
  readonly meetingId: string;
  readonly action: CalendarDriftAction;
  readonly scheduledStart: Date;
  readonly now: Date;
}

/**
 * Raises the ops alert for a moved or deleted event on a call starting inside two hours. Called
 * when the drift is detected, before any restore attempt, so a vendor outage cannot lose it. The
 * alert upserts on its open kind and meeting, so a retried run adds an occurrence, not a row.
 */
export async function raiseNearStartDriftAlert(input: NearStartDriftAlertInput): Promise<void> {
  const { expertProfileId, meetingId, action, scheduledStart, now } = input;
  if (action === 'resized' || scheduledStart.getTime() - now.getTime() >= NEAR_START_MS) return;
  await raiseAdminAlert({
    kind: 'calendar.drift_near_start',
    entityType: 'meeting',
    entityId: meetingId,
    detail: {
      title: 'An expert moved or deleted a call close to its start',
      entityLabel: `Meeting ${meetingId}`,
      evidence: `The call starts ${scheduledStart.toISOString()} and its calendar event was ${action} in the expert's calendar.`,
      facts: [
        ['Meeting', meetingId],
        ['Expert profile', expertProfileId],
        ['Change', action],
        ['Starts', scheduledStart.toISOString()],
      ],
    },
  });
}

/**
 * The reporting side effects of one acted-on calendar drift: an analytics event and the email to
 * the expert. Each is caught and logged, never thrown, so a reporting failure cannot fail the
 * restore run that produced it. The near-start ops alert is raised separately, on detection.
 */
export async function reportCalendarDrift(input: ReportCalendarDriftInput): Promise<void> {
  const { expertProfileId, meetingId, action, outcome, scheduledStart, now } = input;
  const msUntilStart = scheduledStart.getTime() - now.getTime();
  const userId = await resolveUserId(expertProfileId);

  try {
    trackServer(CALENDAR_SERVER_EVENTS.DRIFT_DETECTED, {
      action,
      outcome,
      context_type: input.contextType,
      hours_before_start: Math.round((msUntilStart / 3_600_000) * 10) / 10,
      seconds_since_ping: Math.max(0, Math.round((now.getTime() - input.firstPingAt) / 1000)),
      distinct_id: userId ?? expertProfileId,
    });
  } catch (error: unknown) {
    log.error({ meetingId, error: errorMessage(error) }, 'Drift analytics event failed');
  }

  const recipientUserId =
    outcome === 'restored' && action !== 'resized'
      ? await resolveRecipientUserId(meetingId, expertProfileId)
      : null;
  if (recipientUserId !== null && action !== 'resized') {
    try {
      await notificationEvents.publish('calendar.drift_reverted', {
        correlationId: `calendar_drift_reverted:${meetingId}:${action}:${input.firstPingAt}`,
        userId: recipientUserId,
        meetingId,
        change: action,
        scheduledStartIso: scheduledStart.toISOString(),
        managePath: input.managePath,
        canProposeNewTime: input.contextType === 'case',
      });
    } catch (error: unknown) {
      log.error({ meetingId, error: errorMessage(error) }, 'Drift notification publish failed');
    }
  }
}
