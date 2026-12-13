'use server';

import 'server-only';

import { z } from 'zod';
import { inboundEmailRepliesRepository } from '@balo/db';
import { requireOnboardedUser } from '@/lib/auth/session';
import { hasPlatformCapability, PLATFORM_CAPABILITIES } from '@/lib/authz/platform';
import { actorHoldsPlatformCapability } from '@/lib/authz/live-platform-capability';
import { log } from '@/lib/logging';
import { createPresignedInboundAttachmentDownload } from '@/lib/storage/inbound-email-attachment';

const inputSchema = z.strictObject({
  requestId: z.uuid(),
  attachmentId: z.uuid(),
});

export type EmailReplyAttachmentDownloadResult =
  | { ok: true; url: string }
  | { ok: false; error: 'forbidden' | 'not_found' | 'failed' };

/**
 * Mint a short-lived download URL for one stored attachment of a client's email reply
 * (BAL-697 / ADR-1064). Gated on the platform capability `VIEW_REQUEST_EMAIL_REPLIES`, resolved
 * on the sealed session and then on the LIVE row (BAL-558): a Server Action POSTs straight to its
 * own endpoint, so the session alone would honour a capability revoked days ago.
 *
 * The capability is resolved BEFORE the input is parsed, so a caller without it learns nothing
 * from the shape of an error. The attachment is then looked up WITHIN the stated request, so an
 * attachment filed on another request answers `not_found`, exactly like a missing one.
 *
 * ⚠ THE OBJECT KEY NEVER LEAVES THIS FUNCTION. It is read from the row, handed to the presigner
 * and dropped: the result carries a URL only, and nothing logs a key.
 */
export async function getEmailReplyAttachmentDownloadAction(
  input: z.infer<typeof inputSchema>
): Promise<EmailReplyAttachmentDownloadResult> {
  let user;
  try {
    user = await requireOnboardedUser();
  } catch {
    return { ok: false, error: 'forbidden' };
  }

  if (!hasPlatformCapability(user, PLATFORM_CAPABILITIES.VIEW_REQUEST_EMAIL_REPLIES)) {
    return { ok: false, error: 'forbidden' };
  }
  if (
    !(await actorHoldsPlatformCapability(user.id, PLATFORM_CAPABILITIES.VIEW_REQUEST_EMAIL_REPLIES))
  ) {
    return { ok: false, error: 'forbidden' };
  }

  const parsed = inputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: 'not_found' };
  const { requestId, attachmentId } = parsed.data;

  try {
    const attachment = await inboundEmailRepliesRepository.findStoredAttachmentForRequest(
      attachmentId,
      requestId
    );
    if (attachment === undefined) return { ok: false, error: 'not_found' };

    const url = await createPresignedInboundAttachmentDownload(
      attachment.r2Key,
      attachment.fileName
    );
    return { ok: true, url };
  } catch (error) {
    log.error('Failed to mint an email reply attachment download', {
      requestId,
      attachmentId,
      actorUserId: user.id,
      error: error instanceof Error ? error.message : String(error),
      stack: error instanceof Error ? error.stack : undefined,
    });
    return { ok: false, error: 'failed' };
  }
}
