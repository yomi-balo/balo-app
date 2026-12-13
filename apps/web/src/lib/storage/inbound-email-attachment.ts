import 'server-only';

import { GetObjectCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { r2Client, R2_BUCKET } from '@/lib/storage/r2';
import { attachmentDisposition } from '@/lib/storage/content-disposition';

/**
 * Key prefix every inbound-email attachment lives under. `apps/api` writes the objects
 * (`inbound-email/{replyId}/{attachmentId}`); this module only ever reads them.
 */
export const INBOUND_EMAIL_ATTACHMENT_PREFIX = 'inbound-email/';

/** A download is one staff click: the URL only needs to outlive that request. */
const DOWNLOAD_TTL_SECONDS = 60;

/**
 * Short-lived presigned GET for one stored inbound-email attachment, forcing an attachment
 * disposition with the stored file name and an opaque content type, so a sender-supplied type
 * never decides how the browser treats the bytes.
 *
 * ⚠ PRIVATE BUCKET SPACE, NEVER `R2_PUBLIC_URL`. These are files a client attached to an email;
 * every read is gated by `getEmailReplyAttachmentDownloadAction` (platform capability, then the
 * attachment-belongs-to-this-request lookup) before it reaches this function.
 *
 * ⚠ PREFIX-GUARDED. The key comes from a database row, not from the caller's input, but a
 * presign is a credential: a key outside the inbound-email space is refused rather than signed.
 */
export async function createPresignedInboundAttachmentDownload(
  key: string,
  fileName: string
): Promise<string> {
  if (!key.startsWith(INBOUND_EMAIL_ATTACHMENT_PREFIX)) {
    throw new Error('Refusing to presign a key outside the inbound-email space');
  }
  const command = new GetObjectCommand({
    Bucket: R2_BUCKET,
    Key: key,
    ResponseContentDisposition: attachmentDisposition(fileName),
    ResponseContentType: 'application/octet-stream',
  });
  return getSignedUrl(r2Client, command, { expiresIn: DOWNLOAD_TTL_SECONDS });
}
