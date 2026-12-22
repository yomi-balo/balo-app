import 'server-only';

import {
  clientPartyRecipientsRepository,
  expertsRepository,
  usersRepository,
  type HandOverOpenProposalResult,
} from '@balo/db';
import { mapWithConcurrency } from '@balo/shared/async';
import { PROJECT_SERVER_EVENTS, trackServerAndFlush } from '@/lib/analytics/server';
import { postCancelledTeardown } from '@/lib/meetings/cancelled-teardown-api-client';
import { log } from '@/lib/logging';
import { publishNotificationEvent } from '@/lib/notifications/publish';
import { resolveRequestClientRecipientId } from '@/lib/project-request/request-client-recipient';
import { carryOverProposalDocuments } from '@/lib/proposals/carry-over-proposal-documents';
import { displayNameOf } from './member-removal-shared';
import { partyNameOf } from './party-scope';

export type HandedOverProposal = Extract<HandOverOpenProposalResult, { outcome: 'handed_over' }>;

export interface ProposalHandoverEffectsContext {
  agencyId: string;
  /** The user taking the proposal over. */
  toUserId: string;
  /** The owner or admin handing it over. */
  actorUserId: string;
  handedOver: HandedOverProposal;
}

const MS_PER_HOUR = 3_600_000;
const RECIPIENT_LOOKUP_CONCURRENCY = 4;
/** The most recipients one notice carries, and the most call starts (the API schema's caps). */
const MAX_RECIPIENTS = 100;
const MAX_CALL_STARTS = 25;
const AGENCY_NAME_FALLBACK = 'The agency';
const COMPANY_NAME_FALLBACK = 'your client';
const TITLE_FALLBACK = 'your project';
const FORMER_EXPERT_FALLBACK = 'A former teammate';

function describeError(error: unknown): { error: string; stack: string | undefined } {
  return {
    error: error instanceof Error ? error.message : String(error),
    stack: error instanceof Error ? error.stack : undefined,
  };
}

/** Cancelled calls' R2/Daily/availability teardown, which lives outside the database. */
async function tearDownCancelledCalls(ctx: ProposalHandoverEffectsContext): Promise<void> {
  const { cancelledMeetings } = ctx.handedOver;
  if (cancelledMeetings.length === 0) return;
  try {
    await postCancelledTeardown(
      cancelledMeetings.map((meeting) => ({
        meetingId: meeting.meetingId,
        expertProfileId: meeting.expertProfileId,
        cancelAuditId: meeting.cancelAuditId,
      }))
    );
  } catch (error) {
    log.warn('Proposal handover call teardown failed', {
      projectRequestId: ctx.handedOver.projectRequestId,
      handoverAuditId: ctx.handedOver.auditEventId,
      ...describeError(error),
    });
  }
}

/** Copies the proposal's documents onto the new proposal, keeping each document's kind. */
async function copyDocuments(ctx: ProposalHandoverEffectsContext): Promise<void> {
  const { fromProposalId, toProposalId, projectRequestId } = ctx.handedOver;
  try {
    await carryOverProposalDocuments(fromProposalId, toProposalId, (doc) => doc.kind);
  } catch (error) {
    log.error('Proposal handover document copy failed', {
      projectRequestId,
      fromProposalId,
      toProposalId,
      ...describeError(error),
    });
  }
}

/** The most staff-sent links one notice names (the API schema's cap). */
const MAX_STAFF_LINKS = 5;

/**
 * The request's client contact plus each cancelled call's live booker, deduplicated and capped.
 * A request nobody on the client side has claimed yet resolves to no recipient.
 */
async function resolveClientRecipients(handedOver: HandedOverProposal): Promise<string[]> {
  const { projectRequestId, companyId, requestCreatedByUserId, cancelledMeetings } = handedOver;
  const [requestRecipient, perMeeting] = await Promise.all([
    resolveRequestClientRecipientId({
      id: projectRequestId,
      companyId,
      createdByUserId: requestCreatedByUserId,
    }),
    mapWithConcurrency(cancelledMeetings, RECIPIENT_LOOKUP_CONCURRENCY, (meeting) =>
      clientPartyRecipientsRepository.resolveClientPartyRecipients({
        meetingId: meeting.meetingId,
        companyId,
      })
    ),
  ]);
  const ids = [
    ...(requestRecipient === undefined ? [] : [requestRecipient]),
    ...perMeeting.flatMap((recipients) => recipients.recipientUserIds),
  ];
  return [...new Set(ids)].slice(0, MAX_RECIPIENTS);
}

/** The departed expert's display name, or a neutral fallback when it can't be read. */
async function formerExpertNameOf(fromExpertProfileId: string): Promise<string> {
  const profile = await expertsRepository.findDisplayProfileById(fromExpertProfileId);
  if (profile === undefined) return FORMER_EXPERT_FALLBACK;
  const names = await usersRepository.findNamesByIds([profile.userId]);
  const person = names.find((row) => row.id === profile.userId);
  const full = [person?.firstName, person?.lastName].filter(Boolean).join(' ').trim();
  return full.length > 0 ? full : FORMER_EXPERT_FALLBACK;
}

/**
 * The client-side recipients, or none when the lookup fails: the new expert and the Balo owner are
 * told in the same notice, so a failed client lookup must not swallow theirs.
 */
async function resolveClientRecipientsOrNone(handedOver: HandedOverProposal): Promise<string[]> {
  try {
    return await resolveClientRecipients(handedOver);
  } catch (error) {
    log.error('Proposal handover client recipients failed', {
      projectRequestId: handedOver.projectRequestId,
      handoverAuditId: handedOver.auditEventId,
      ...describeError(error),
    });
    return [];
  }
}

async function publishReassigned(ctx: ProposalHandoverEffectsContext): Promise<void> {
  const { handedOver, toUserId, actorUserId, agencyId } = ctx;
  try {
    const [agencyName, clientCompanyName, names, formerExpertName, recipientUserIds] =
      await Promise.all([
        partyNameOf('agency', agencyId),
        partyNameOf('company', handedOver.companyId),
        usersRepository.findNamesByIds([toUserId]),
        formerExpertNameOf(handedOver.fromExpertProfileId),
        resolveClientRecipientsOrNone(handedOver),
      ]);
    const expertName = await displayNameOf(toUserId, names, { emailFallback: false });

    await publishNotificationEvent('proposal.expert_reassigned', {
      correlationId: handedOver.auditEventId,
      projectRequestId: handedOver.projectRequestId,
      relationshipId: handedOver.toRelationshipId,
      title: handedOver.title ?? TITLE_FALLBACK,
      agencyName: agencyName ?? AGENCY_NAME_FALLBACK,
      companyId: handedOver.companyId,
      clientCompanyName: clientCompanyName ?? COMPANY_NAME_FALLBACK,
      expertProfileId: handedOver.toExpertProfileId,
      expertName,
      formerExpertName,
      proposalStatus: handedOver.proposalStatus,
      cancelledCallStartsIso: handedOver.cancelledMeetings
        .slice(0, MAX_CALL_STARTS)
        .map((meeting) => meeting.scheduledStart.toISOString()),
      shareLinksRevoked: handedOver.revokedShareLinkCount > handedOver.revokedContactLinks.length,
      revokedStaffLinks: handedOver.revokedContactLinks.slice(0, MAX_STAFF_LINKS).map((link) => ({
        recipientEmail: link.recipientEmail,
        recipientFirstName: link.recipientFirstName,
      })),
      baloOwnerUserId: handedOver.baloOwnerUserId,
      recipientUserIds,
      assignedToSelf: toUserId === actorUserId,
      actorUserId,
    });
  } catch (error) {
    log.warn('Proposal reassignment notification failed', {
      projectRequestId: handedOver.projectRequestId,
      handoverAuditId: handedOver.auditEventId,
      ...describeError(error),
    });
  }
}

/** Copies the documents, then tells the client and the new expert, so the notice follows the copy. */
async function copyThenNotify(ctx: ProposalHandoverEffectsContext): Promise<void> {
  await copyDocuments(ctx);
  await publishReassigned(ctx);
}

/** Whole hours the proposal waited between the expert's departure and now. */
function hoursWaiting(departedAt: Date, now: number): number {
  return Math.max(0, Math.floor((now - departedAt.getTime()) / MS_PER_HOUR));
}

function trackReassigned(ctx: ProposalHandoverEffectsContext): void {
  const { handedOver, toUserId, actorUserId } = ctx;
  try {
    trackServerAndFlush(PROJECT_SERVER_EVENTS.PROPOSAL_EXPERT_REASSIGNED, {
      proposal_status: handedOver.proposalStatus,
      hours_waiting: hoursWaiting(handedOver.departedAt, Date.now()),
      assigned_to_self: toUserId === actorUserId,
      cancelled_call_count: handedOver.cancelledMeetings.length,
      direct_request: handedOver.repointedDirectRequest,
      distinct_id: actorUserId,
    });
  } catch (error) {
    log.warn('Proposal reassignment analytics failed', {
      projectRequestId: handedOver.projectRequestId,
      ...describeError(error),
    });
  }
}

/**
 * Everything that runs AFTER a proposal handover committed: the cancelled calls' teardown, the
 * document copy followed by the notification, and the analytics event. Each step is logged and
 * swallowed, because the proposal has already moved and the action must still report success.
 */
export async function runProposalHandoverEffects(
  ctx: ProposalHandoverEffectsContext
): Promise<void> {
  const pending = [tearDownCancelledCalls(ctx), copyThenNotify(ctx)];
  trackReassigned(ctx);
  await Promise.all(pending);
}
