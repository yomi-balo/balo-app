import 'server-only';

import {
  clientPartyRecipientsRepository,
  partyMembershipsRepository,
  usersRepository,
  type ReassignDeliveringExpertResult,
} from '@balo/db';
import { mapWithConcurrency } from '@balo/shared/async';
import { deriveSessionEstimate } from '@balo/shared/credit';
import { log } from '@/lib/logging';
import { ENGAGEMENT_SERVER_EVENTS, trackServerAndFlush } from '@/lib/analytics/server';
import { postExpertHandover } from '@/lib/meetings/expert-handover-api-client';
import { publishNotificationEvent } from '@/lib/notifications/publish';
import { displayNameOf } from './member-removal-shared';
import { partyNameOf } from './party-scope';

export type ReassignedHandover = Extract<ReassignDeliveringExpertResult, { outcome: 'reassigned' }>;

export interface HandoverEffectsContext {
  engagementId: string;
  /** The user taking the work over. */
  toUserId: string;
  /** The owner or admin handing it over. */
  actorUserId: string;
  reassigned: ReassignedHandover;
}

const MS_PER_HOUR = 3_600_000;
const RECIPIENT_LOOKUP_CONCURRENCY = 4;
const AGENCY_NAME_FALLBACK = 'The agency';
const COMPANY_NAME_FALLBACK = 'your client';
const TITLE_FALLBACK = 'this work';

function describeError(error: unknown): { error: string; stack: string | undefined } {
  return {
    error: error instanceof Error ? error.message : String(error),
    stack: error instanceof Error ? error.stack : undefined,
  };
}

/** Hands the re-pointed meetings to the API, whose retried jobs move the calendar entries. */
async function redeliverCalendars(ctx: HandoverEffectsContext): Promise<void> {
  const { reassigned } = ctx;
  if (reassigned.upcomingMeetings.length === 0) return;
  try {
    await postExpertHandover({
      handoverAuditId: reassigned.auditEventId,
      fromExpertProfileId: reassigned.fromExpertProfileId,
      toExpertProfileId: reassigned.toExpertProfileId,
      meetingIds: reassigned.upcomingMeetings.map((meeting) => meeting.meetingId),
    });
  } catch (error) {
    log.error('Calendar hand-off after expert reassignment failed', {
      engagementId: ctx.engagementId,
      handoverAuditId: reassigned.auditEventId,
      ...describeError(error),
    });
  }
}

/** The most recipients one notice carries (the API schema's cap). */
const MAX_RECIPIENTS = 100;

/** The person who raised a project, when they still hold a live membership of the company. */
async function liveRequester(reassigned: ReassignedHandover): Promise<string[]> {
  const { requesterUserId, companyId } = reassigned;
  if (requesterUserId === null) return [];
  const stillMember = await clientPartyRecipientsRepository.bookerStillParticipatesInCompany(
    companyId,
    requesterUserId
  );
  return stillMember ? [requesterUserId] : [];
}

/** The company's owners/admins, plus the live booker of each of the given meetings. */
async function adminsAndBookers(
  companyId: string,
  meetingIds: readonly string[]
): Promise<string[]> {
  if (meetingIds.length === 0) {
    return partyMembershipsRepository.listAdminUserIds('company', companyId);
  }
  const perMeeting = await mapWithConcurrency(
    meetingIds,
    RECIPIENT_LOOKUP_CONCURRENCY,
    (meetingId) =>
      clientPartyRecipientsRepository.resolveClientPartyRecipients({ meetingId, companyId })
  );
  return perMeeting.flatMap((recipients) => recipients.recipientUserIds);
}

/**
 * The client side's recipients: the owners/admins, each upcoming meeting's live booker, and the
 * person who raised the work while they are still a member (a project's request creator, or the
 * booker of a case's most recent meeting). Deduplicated, at most {@link MAX_RECIPIENTS}.
 */
async function resolveClientRecipients(reassigned: ReassignedHandover): Promise<string[]> {
  const { companyId, upcomingMeetings, latestMeetingId } = reassigned;
  const meetingIds = new Set(upcomingMeetings.map((meeting) => meeting.meetingId));
  if (latestMeetingId !== null) meetingIds.add(latestMeetingId);
  const [base, requester] = await Promise.all([
    adminsAndBookers(companyId, [...meetingIds]),
    liveRequester(reassigned),
  ]);
  return [...new Set([...base, ...requester])].slice(0, MAX_RECIPIENTS);
}

/**
 * Fractional hours until the earliest consultation that has not yet ended; undefined when none
 * is. A call whose start has passed but not its end counts as 0, so the urgent notice still goes.
 */
function hoursToNextConsultation(reassigned: ReassignedHandover, now: number): number | undefined {
  const starts = reassigned.upcomingMeetings
    .filter((meeting) => meeting.scheduledEnd.getTime() > now)
    .map((meeting) => meeting.scheduledStart.getTime());
  if (starts.length === 0) return undefined;
  return Math.max(0, Math.min(...starts) - now) / MS_PER_HOUR;
}

/** A case's new client per-minute rate (fee applied); undefined for a project or a rate-less expert. */
function clientRatePerMinuteMinor(reassigned: ReassignedHandover): number | undefined {
  const rate = reassigned.toExpertRateCents;
  if (reassigned.engagementType !== 'case' || rate === null || rate <= 0) return undefined;
  return deriveSessionEstimate({ expertRateMinorPerMinute: rate, estimatedMinutes: 0 })
    .clientRateMinorPerMinute;
}

async function publishReassigned(ctx: HandoverEffectsContext): Promise<void> {
  const { reassigned, toUserId, actorUserId } = ctx;
  try {
    const [agencyName, clientCompanyName, names, recipientUserIds] = await Promise.all([
      partyNameOf('agency', reassigned.deliveringAgencyId),
      partyNameOf('company', reassigned.companyId),
      usersRepository.findNamesByIds([toUserId]),
      resolveClientRecipients(reassigned),
    ]);
    const expertName = await displayNameOf(toUserId, names, { emailFallback: false });
    const hours = hoursToNextConsultation(reassigned, Date.now());
    const clientRate = clientRatePerMinuteMinor(reassigned);

    await publishNotificationEvent('engagement.expert_reassigned', {
      correlationId: reassigned.auditEventId,
      engagementId: ctx.engagementId,
      engagementType: reassigned.engagementType,
      title: reassigned.title ?? TITLE_FALLBACK,
      agencyName: agencyName ?? AGENCY_NAME_FALLBACK,
      clientCompanyName: clientCompanyName ?? COMPANY_NAME_FALLBACK,
      expertProfileId: reassigned.toExpertProfileId,
      expertName,
      recipientUserIds,
      assignedToSelf: toUserId === actorUserId,
      ...(hours === undefined ? {} : { hoursToNextConsultation: hours }),
      ...(clientRate === undefined ? {} : { clientRatePerMinuteMinor: clientRate }),
      actorUserId,
    });
  } catch (error) {
    log.warn('Expert reassignment notification failed', {
      engagementId: ctx.engagementId,
      handoverAuditId: reassigned.auditEventId,
      ...describeError(error),
    });
  }
}

/** Whole hours the work waited between the former expert's departure and now; null when unknown. */
function hoursWaiting(departedAt: Date | null, now: number): number | null {
  if (departedAt === null) return null;
  return Math.max(0, Math.floor((now - departedAt.getTime()) / MS_PER_HOUR));
}

function trackReassigned(ctx: HandoverEffectsContext): void {
  const { reassigned, toUserId, actorUserId } = ctx;
  try {
    trackServerAndFlush(ENGAGEMENT_SERVER_EVENTS.EXPERT_REASSIGNED, {
      engagement_type: reassigned.engagementType,
      hours_waiting: hoursWaiting(reassigned.departedAt, Date.now()),
      assigned_to_self: toUserId === actorUserId,
      distinct_id: actorUserId,
    });
  } catch (error) {
    log.warn('Expert reassignment analytics failed', {
      engagementId: ctx.engagementId,
      ...describeError(error),
    });
  }
}

/**
 * Everything that runs AFTER an expert handover committed: the calendar hand-off, the
 * notification and the analytics event, independently. Each is logged and swallowed, because the
 * work has already moved and the action must still report success.
 */
export async function runHandoverEffects(ctx: HandoverEffectsContext): Promise<void> {
  const pending = [redeliverCalendars(ctx), publishReassigned(ctx)];
  trackReassigned(ctx);
  await Promise.all(pending);
}
