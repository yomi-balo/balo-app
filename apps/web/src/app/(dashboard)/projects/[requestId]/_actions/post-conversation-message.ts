'use server';

import 'server-only';

import { z } from 'zod';
import { conversationsRepository } from '@balo/db';
import { requireOnboardedUser } from '@/lib/auth/session';
import { log } from '@/lib/logging';
import { publishNotificationEvent } from '@/lib/notifications/publish';
import { publishConversationEvent } from '@/lib/realtime/ably-server';
import { CONVERSATION_EVENT_MESSAGE } from '@/lib/realtime/channels';
import { sanitizeProjectHtml } from '@/lib/sanitize/project-html';
import { plainMessageToHtml } from '@/lib/sanitize/plain-message-html';
import { htmlToPlainText } from '@/components/balo/rich-text/plain-text';
import { findKickoffEngagementId } from '@/lib/project-request/request-delivery';
import { resolveConversationAccess } from '@/lib/project-request/resolve-conversation-access';
import { resolveRequestClientRecipientId } from '@/lib/project-request/request-client-recipient';
import {
  MESSAGE_MAX_TEXT,
  previewOfPlainText,
  type ConversationMessageView,
} from '@/lib/project-request/conversation-view-types';

const inputSchema = z.object({
  requestId: z.uuid(),
  relationshipId: z.uuid(),
  // 20000 = coarse server DoS bound on the raw text payload; the UX limit is
  // MESSAGE_MAX_TEXT plain chars, enforced below after strip.
  body: z.string().min(1).max(20000),
});

export type PostConversationMessageResult =
  | { success: true; message: ConversationMessageView }
  | { success: false; error: string };

/**
 * The kickoff engagement id as a payload fragment (`{}` before kickoff). A failed lookup must
 * never fail a message that is already persisted: it degrades to the pre-kickoff payload, and
 * is logged.
 */
async function kickoffEngagementField(
  request: { id: string; status: string },
  userId: string
): Promise<{ engagementId?: string }> {
  try {
    const engagementId = await findKickoffEngagementId(request);
    return engagementId === undefined ? {} : { engagementId };
  } catch (error) {
    log.warn('Failed to resolve the kickoff engagement for a message notification', {
      requestId: request.id,
      userId,
      error: error instanceof Error ? error.message : String(error),
    });
    return {};
  }
}

type GrantedAccess = Extract<Awaited<ReturnType<typeof resolveConversationAccess>>, { ok: true }>;

interface MessageNoticeInput {
  access: GrantedAccess;
  messageId: string;
  conversationId: string;
  requestId: string;
  relationshipId: string;
  senderUserId: string;
  senderName: string;
  plainText: string;
}

/**
 * Publishes `conversation.message_posted` for a message that is already persisted.
 *
 * BAL-424: the anchor is the seam, so this same event serves a Case with no request. This is the
 * RELATIONSHIP arm, hence `projectRequestId` is set. `engagementId` is set only once the request
 * has been kicked off and a delivery engagement exists (BAL-687), so the engine can drop a
 * delivering expert whose membership ended; it never changes the link, which follows
 * `contextType`.
 *
 * BAL-690: a client-bound notice goes to the request client recipient (the creator while they hold
 * `participate`, else the company owner), not the raw creator. With no such recipient the notice
 * is skipped. An expert-bound notice needs none.
 */
async function publishMessageNotice(input: MessageNoticeInput): Promise<void> {
  const { access, requestId } = input;
  const engagementField = await kickoffEngagementField(access.request, input.senderUserId);
  const clientRecipient = access.recipient.role === 'client' ? access.recipient : undefined;
  const clientRecipientId = clientRecipient
    ? await resolveRequestClientRecipientId({
        id: requestId,
        companyId: access.request.companyId,
        createdByUserId: clientRecipient.userId,
      })
    : undefined;
  if (clientRecipient && clientRecipientId === undefined) return;

  publishNotificationEvent('conversation.message_posted', {
    correlationId: input.messageId,
    conversationId: input.conversationId,
    contextType: 'relationship',
    contextId: input.relationshipId,
    projectRequestId: requestId,
    ...engagementField,
    title: access.request.title,
    senderName: input.senderName,
    recipientRole: access.recipient.role,
    recipientId: clientRecipientId,
    expertProfileId:
      access.recipient.role === 'expert' ? access.recipient.expertProfileId : undefined,
    preview: previewOfPlainText(input.plainText),
    // This composer is the project-request stage, never the in-call panel (BAL-132).
    sentDuringMeeting: false,
  }).catch(() => {
    // publishNotificationEvent logs internally.
  });
}

/**
 * Post a conversation message (BAL-271 / A4).
 *
 * THE ONLY `conversation_messages` insert path for TYPED messages — strictly
 * user-triggered (BAL-212: nothing auto-posts). The one other insert is the request-share card,
 * posted inside `requestSharedFilesRepository.share()` and reached only from
 * `confirmRequestFileUploadAction`; it is just as user-triggered (the sharer pressed Share) and
 * carries `request_shared_file_id`, which every other reader excludes. IDOR-safe via
 * `resolveConversationAccess` (the relationshipId is a CLAIM, validated against
 * the server-loaded graph + lens). The composer's plain text is converted to
 * minimal HTML and sanitised BEFORE persist (D4).
 *
 * `postMessage` is called STANDALONE (not inside a wider transaction), so its
 * bare-insert docblock contract is satisfied without SAVEPOINTs.
 *
 * Deliberately NO `revalidatePath`: chat state is island-local + realtime — a
 * full-page revalidate would wipe composer/tab state mid-conversation.
 */
export async function postConversationMessageAction(
  input: z.infer<typeof inputSchema>
): Promise<PostConversationMessageResult> {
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
  const { requestId, relationshipId, body } = parsed.data;

  try {
    const access = await resolveConversationAccess(user, requestId, relationshipId);
    if (!access.ok) {
      return { success: false, error: access.error };
    }

    // SECURITY BOUNDARY: plain text → escaped minimal HTML → sanitiser, before persist.
    const html = sanitizeProjectHtml(plainMessageToHtml(body));
    const plainText = htmlToPlainText(html);
    if (plainText.length === 0) {
      return { success: false, error: 'Type a message first.' };
    }
    if (plainText.length > MESSAGE_MAX_TEXT) {
      return {
        success: false,
        error: `Keep your message under ${MESSAGE_MAX_TEXT} characters.`,
      };
    }

    const { conversationId } = access;
    const row = await conversationsRepository.postMessage({
      conversationId,
      senderUserId: user.id,
      body: html,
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

    // Sending = you've read your own thread up to this instant. Never fail the
    // posted message over a watermark hiccup.
    try {
      await conversationsRepository.markThreadRead({
        conversationId,
        userId: user.id,
        at: row.createdAt,
      });
    } catch (error) {
      log.warn('Failed to advance read watermark after post', {
        requestId,
        relationshipId,
        conversationId,
        userId: user.id,
        error: error instanceof Error ? error.message : String(error),
      });
    }

    // BAL-279: both publishes are deferred to Next's `after()` inside their
    // publishers — they run after the response flushes but before the function can
    // freeze, so neither the ephemeral realtime ping nor the durable notification
    // is cut short, and neither adds latency to this action. Both never throw.
    void publishConversationEvent(conversationId, CONVERSATION_EVENT_MESSAGE, messageView);

    await publishMessageNotice({
      access,
      messageId: row.id,
      conversationId,
      requestId,
      relationshipId,
      senderUserId: user.id,
      senderName,
      plainText,
    });

    log.info('Conversation message posted', {
      requestId,
      relationshipId,
      conversationId,
      userId: user.id,
      messageId: row.id,
    });

    return { success: true, message: messageView };
  } catch (error) {
    log.error('Failed to post conversation message', {
      requestId,
      relationshipId,
      userId: user.id,
      error: error instanceof Error ? error.message : String(error),
      stack: error instanceof Error ? error.stack : undefined,
    });
    return { success: false, error: 'Could not send your message. Please try again.' };
  }
}
