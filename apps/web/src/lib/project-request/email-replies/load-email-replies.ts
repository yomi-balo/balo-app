import 'server-only';

import { inboundEmailRepliesRepository } from '@balo/db';
import type { SessionUser } from '@/lib/auth/session';
import { hasPlatformCapability, PLATFORM_CAPABILITIES } from '@/lib/authz/platform';

/** One attachment chip on a filed reply. No object key, no download token: neither crosses here. */
export interface EmailReplyAttachmentView {
  id: string;
  fileName: string;
  /** The stored size once saved, else the size the email declared. */
  sizeBytes: number | null;
  status: 'pending' | 'stored' | 'failed';
}

/** One client email reply, as the staff "Email replies" section renders it. */
export interface EmailReplyView {
  id: string;
  /** The sender's display name, else their address. */
  senderName: string;
  senderAddress: string;
  /** From an address the client contact, their company members and their domain don't cover. */
  held: boolean;
  subject: string | null;
  /** Plain text. Never HTML, never markdown. */
  body: string;
  /** When the sender's mail client sent it; `null` when the email carried no usable time. */
  sentAtIso: string | null;
  /** When Balo filed it. The shown time is `sentAtIso ?? receivedAtIso`. */
  receivedAtIso: string;
  attachments: EmailReplyAttachmentView[];
}

/**
 * Server loader for the staff "Email replies" section (BAL-697 / ADR-1064). Returns `null` when
 * the viewer does not hold `VIEW_REQUEST_EMAIL_REPLIES`, BEFORE any read: the section does not
 * exist for them, and a reply is client-authored mail that no other surface may carry.
 *
 * ⚠ THIS AND `get-email-reply-attachment-download.ts` ARE THE ONLY READERS OF THE REPLY
 * REPOSITORY (`invariants/inbound-email-replies-staff-only.test.ts`). `r2Key` and the download
 * token are never selected by `listForRequest`, so the projection below cannot leak them.
 *
 * Let a throw reach `error.tsx`: no swallow, the `loadBaloPanel` posture.
 */
export async function loadEmailReplies(
  user: SessionUser,
  requestId: string
): Promise<EmailReplyView[] | null> {
  if (!hasPlatformCapability(user, PLATFORM_CAPABILITIES.VIEW_REQUEST_EMAIL_REPLIES)) return null;

  const replies = await inboundEmailRepliesRepository.listForRequest(requestId);
  return replies.map((reply) => ({
    id: reply.id,
    senderName: reply.senderName ?? reply.senderAddress,
    senderAddress: reply.senderAddress,
    held: reply.status === 'held',
    subject: reply.subject,
    body: reply.body,
    sentAtIso: reply.sentAt?.toISOString() ?? null,
    receivedAtIso: reply.receivedAt.toISOString(),
    attachments: reply.attachments.map((attachment) => ({
      id: attachment.id,
      fileName: attachment.fileName,
      sizeBytes: attachment.sizeBytes ?? attachment.declaredSizeBytes,
      status: attachment.status,
    })),
  }));
}
