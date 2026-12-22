'use server';

import 'server-only';

import { z } from 'zod';
import {
  caseEngagementsRepository,
  caseMissedCallsRepository,
  conversationsRepository,
  meetingRingsRepository,
} from '@balo/db';
import { CALL_NOW_MESSAGE_WINDOW_MS } from '@balo/shared/meetings';
import { CASE_MESSAGING_SERVER_EVENTS, trackServerAndFlush } from '@/lib/analytics/server';
import { requireOnboardedUser } from '@/lib/auth/session';
import { errorMessage, log } from '@/lib/logging';
import { publishConversationEvent } from '@/lib/realtime/ably-server';
import { CONVERSATION_EVENT_MESSAGE } from '@/lib/realtime/channels';
import { sanitizeProjectHtml } from '@/lib/sanitize/project-html';
import { plainMessageToHtml } from '@/lib/sanitize/plain-message-html';
import { htmlToPlainText } from '@/components/balo/rich-text/plain-text';
import { resolveCaseAccess } from '@/lib/cases/resolve-case-access';
import {
  MESSAGE_MAX_TEXT,
  previewOfPlainText,
} from '@/lib/project-request/conversation-view-types';
import type { ConversationMessageView } from '@/lib/conversations/conversation-view-types';
import {
  publishCaseMessagePosted,
  resolveCaseNotifyContext,
} from '../_lib/case-conversation-notify';
import type { PostCaseMessageResult } from './_types/case-action-types';

type AwaitingExpertReplyRow = NonNullable<
  Awaited<ReturnType<typeof caseEngagementsRepository.findAwaitingExpertReply>>
>;

/**
 * The case's awaiting-reply row BEFORE this post, or `undefined`. A read failure degrades to
 * `undefined` (no first-reply analytics) and never fails the post.
 */
async function readAwaitingBeforePost(
  engagementId: string
): Promise<AwaitingExpertReplyRow | undefined> {
  try {
    return await caseEngagementsRepository.findAwaitingExpertReply(engagementId);
  } catch (error) {
    log.warn('Awaiting-reply read failed before case post', {
      engagementId,
      error: errorMessage(error),
    });
    return undefined;
  }
}

/**
 * Fires `case_first_expert_reply` when this post ended the awaiting state. The predicate is
 * evaluated by the repository (expert side = the delivering expert or an agency colleague), so
 * no lens is compared here: if the case was awaiting before the post and is not after it, this
 * post was the first expert-side reply. Never throws.
 */
async function trackFirstExpertReply(input: {
  before: AwaitingExpertReplyRow;
  postedAt: Date;
  userId: string;
}): Promise<void> {
  const { before, postedAt, userId } = input;
  try {
    const after = await caseEngagementsRepository.findAwaitingExpertReply(before.engagementId);
    if (after !== undefined) return;
    trackServerAndFlush(CASE_MESSAGING_SERVER_EVENTS.CASE_FIRST_EXPERT_REPLY, {
      minutes_to_reply: Math.max(
        0,
        Math.floor((postedAt.getTime() - before.firstClientMessageAt.getTime()) / 60_000)
      ),
      expert_signed_in: before.expertSignedInAtOpen,
      engagement_id: before.engagementId,
      distinct_id: userId,
    });
  } catch (error) {
    log.warn('First expert reply analytics failed', {
      engagementId: before.engagementId,
      error: errorMessage(error),
    });
  }
}

/**
 * The ring id a message sent from the call-ended card flags it with, or `undefined` when it is an
 * ordinary message (no ring given, or it fails a check). Only an
 * unanswered ring the sender placed as the client, on this case, that ended inside the message
 * window and that the sender has not already written after, is eligible. A declined ring's
 * message is an ordinary message (no missed-call email exists to swap), and so is any that fails
 * a check. Never throws and never fails the post.
 */
async function resolveMissedCallFlag(input: {
  ringId: string | undefined;
  userId: string;
  engagementId: string;
  conversationId: string;
}): Promise<string | undefined> {
  const { ringId, userId, engagementId, conversationId } = input;
  if (ringId === undefined) return undefined;
  try {
    const ring = await meetingRingsRepository.findByIdForParty(ringId, userId);
    const endedAt = ring?.endedAt ?? null;
    const eligible =
      ring !== undefined &&
      endedAt !== null &&
      ring.callerUserId === userId &&
      ring.callerSide === 'client' &&
      ring.engagementId === engagementId &&
      Date.now() - endedAt.getTime() <= CALL_NOW_MESSAGE_WINDOW_MS;
    if (!eligible) {
      log.warn('Missed-call flag refused: ring not eligible', { ringId, engagementId, userId });
      return undefined;
    }
    if (ring.status !== 'unanswered' && ring.status !== 'declined') {
      log.warn('Missed-call flag refused: ring was not missed', {
        ringId,
        engagementId,
        status: ring.status,
      });
      return undefined;
    }
    const alreadyWrote = await caseMissedCallsRepository.hasMessageFromSenderSince({
      conversationId,
      senderUserId: userId,
      since: endedAt,
    });
    if (alreadyWrote) {
      log.warn('Missed-call flag refused: sender already wrote since the ring', {
        ringId,
        engagementId,
        userId,
      });
      return undefined;
    }
    return ring.status === 'unanswered' ? ringId : undefined;
  } catch (error) {
    log.warn('Missed-call flag check failed — posting as an ordinary message', {
      ringId,
      engagementId,
      error: errorMessage(error),
    });
    return undefined;
  }
}

const inputSchema = z
  .object({
    engagementId: z.uuid(),
    // 20000 = a coarse server DoS bound on the RAW payload; the UX limit is
    // MESSAGE_MAX_TEXT *plain* characters, enforced below after the strip.
    body: z.string().min(1).max(20000),
    /** The Call now ring whose end card this message was left from (BAL-707). */
    missedCallRingId: z.uuid().optional(),
  })
  .strict();

/**
 * BAL-421 — post a message into a CASE's conversation.
 *
 * ⚠ THE PROJECT-REQUEST ACTION CANNOT BE REUSED. Every existing conversation action takes
 * `{ requestId, relationshipId }` and resolves access through the request graph; a case has
 * NEITHER. This is the engagement-anchored parallel, gated by `resolveCaseAccess`.
 *
 * ⚠⚠ THE GATE IS RE-RUN IN FULL, EVERY CALL. Server Actions bypass middleware, so this must
 * never trust the page's earlier decision. `conversation_contexts.context_id` has no FK and no
 * RLS, so an unchecked `engagementId` from a crafted request body would resolve to another
 * tenant's thread and post into it.
 *
 * ⚠⚠ AND IT ADDITIONALLY REQUIRES `conversationWritable`. Read access and WRITE access are
 * separate questions: a CLOSED case stays fully readable by everyone who could read it while
 * it was open, but nobody may post to it. That predicate is
 * `engagementConversationIsWritable(engagementStatus)`, composed ONCE at the gate — never
 * re-derived here, so the composer's enabled state and this refusal cannot disagree.
 *
 * ⚠ SECURITY BOUNDARY: plain text → escaped minimal HTML → sanitiser, BEFORE persist. The
 * stored body is the sanitised HTML, and the realtime payload carries that same string.
 *
 * ⚠ NO `revalidatePath`. Chat state is island-local + realtime; a full-page revalidate would
 * wipe the composer mid-conversation.
 */
export async function postCaseMessageAction(
  input: z.infer<typeof inputSchema>
): Promise<PostCaseMessageResult> {
  let user;
  try {
    user = await requireOnboardedUser();
  } catch {
    return { success: false, error: 'You are not signed in.' };
  }

  const parsed = inputSchema.safeParse(input);
  if (!parsed.success) {
    return { success: false, error: 'Invalid request.' };
  }
  const { engagementId, body, missedCallRingId } = parsed.data;

  try {
    const access = await resolveCaseAccess(engagementId, user.id);
    if (access === null) {
      return { success: false, error: 'This case is no longer available.' };
    }
    if (!access.conversationWritable) {
      return { success: false, error: 'This case is closed, so the conversation is read-only.' };
    }

    const html = sanitizeProjectHtml(plainMessageToHtml(body));
    const plainText = htmlToPlainText(html);
    if (plainText.length === 0) {
      return { success: false, error: 'Type a message first.' };
    }
    if (plainText.length > MESSAGE_MAX_TEXT) {
      return { success: false, error: `Keep your message under ${MESSAGE_MAX_TEXT} characters.` };
    }

    const { conversationId } = access;
    // Resolved BEFORE the post: the check "has the sender written since the ring" must not see
    // this message.
    const flaggedRingId = await resolveMissedCallFlag({
      ringId: missedCallRingId,
      userId: user.id,
      engagementId,
      conversationId,
    });
    const awaitingBefore = await readAwaitingBeforePost(engagementId);
    const row = await conversationsRepository.postMessage({
      conversationId,
      senderUserId: user.id,
      body: html,
      // ⚠ NO `sentDuringMeetingId`. This composer is the CASE SURFACE, never the in-call
      // panel (BAL-132 owns that seam).
    });

    const senderName =
      [user.firstName, user.lastName].filter(Boolean).join(' ').trim() || 'Participant';
    const messageView: ConversationMessageView = {
      id: row.id,
      conversationId,
      bodyHtml: row.body,
      senderUserId: user.id,
      senderName,
      createdAtIso: row.createdAt.toISOString(),
    };

    // Sending = you have read your own thread up to this instant. Never fail the posted
    // message over a watermark hiccup.
    try {
      await conversationsRepository.markThreadRead({
        conversationId,
        userId: user.id,
        at: row.createdAt,
      });
    } catch (error) {
      log.warn('Failed to advance read watermark after case post', {
        engagementId,
        conversationId,
        userId: user.id,
        error: errorMessage(error),
      });
    }

    void publishConversationEvent(conversationId, CONVERSATION_EVENT_MESSAGE, messageView);

    if (awaitingBefore !== undefined) {
      await trackFirstExpertReply({
        before: awaitingBefore,
        postedAt: row.createdAt,
        userId: user.id,
      });
    }

    // ── ⚠⚠ POST-COMMIT AND POST-BROADCAST. NOTHING BELOW MAY FAIL THIS MESSAGE. ──
    // The row is persisted and the Ably event is already on the wire, so a failure here would
    // toast "could not send" for a message the sender can SEE in the thread — and the retry
    // would DOUBLE-POST. Both reads are therefore individually `.catch`-guarded:
    //   · the case title degrades to a neutral label;
    //   · the recipient lookup degrades to NO fan-out. `resolveCaseNotifyTargets` reaches
    //     `companiesRepository.findOwnerUserIdByCompanyId` on the expert lens, which its own
    //     docblock says still THROWS on a transient DB error so a caller can retry — but this
    //     caller must not, and cannot. A missed notification is strictly better than a
    //     duplicated message.
    const { title: caseTitle, targets } = await resolveCaseNotifyContext({
      access,
      engagementId,
      conversationId,
      userId: user.id,
      findCaseTitle: (id) => caseEngagementsRepository.findByEngagementId(id),
      onTargetsFailed: (error) => {
        log.warn('Case notify target resolution failed after commit — no fan-out', {
          engagementId,
          conversationId,
          userId: user.id,
          error: errorMessage(error),
        });
      },
    });
    if (targets !== undefined) {
      publishCaseMessagePosted({
        access,
        targets,
        title: caseTitle,
        senderName,
        correlationId: row.id,
        preview: previewOfPlainText(plainText),
        missedCallRingId: flaggedRingId,
      });
    }

    log.info('Case conversation message posted', {
      engagementId,
      conversationId,
      userId: user.id,
      messageId: row.id,
    });

    return { success: true, message: messageView };
  } catch (error) {
    log.error('Failed to post case conversation message', {
      engagementId,
      userId: user.id,
      error: errorMessage(error),
      stack: error instanceof Error ? error.stack : undefined,
    });
    return { success: false, error: 'Could not send your message. Please try again.' };
  }
}
