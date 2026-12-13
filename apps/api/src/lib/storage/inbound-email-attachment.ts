import { PutObjectCommand } from '@aws-sdk/client-s3';
import { r2Client, R2_BUCKET } from './r2.js';

/**
 * Key prefix every inbound-email attachment lives under. `apps/web` presigns reads under the same
 * prefix (`lib/storage/inbound-email-attachment.ts`); this module is the only writer.
 */
export const INBOUND_EMAIL_ATTACHMENT_PREFIX = 'inbound-email/';

const FALLBACK_CONTENT_TYPE = 'application/octet-stream';
const MAX_CONTENT_TYPE_CHARS = 100;
/** RFC 6838 `type/subtype` with the restricted-name characters only: no parameters, no spaces. */
const MEDIA_TYPE_PATTERN = /^[a-z0-9!#$&^_.+-]+\/[a-z0-9!#$&^_.+-]+$/;

/**
 * A sender-declared content type reduced to a bare lowercase `type/subtype`: parameters are
 * stripped and anything that is not a well-formed media type becomes `application/octet-stream`.
 * The value reaches an R2 object's `Content-Type`, so it must never carry header-shaped text.
 */
export function sanitizeInboundContentType(declared: string): string {
  const [mediaType = ''] = declared.slice(0, MAX_CONTENT_TYPE_CHARS).split(';');
  const normalised = mediaType.trim().toLowerCase();
  return MEDIA_TYPE_PATTERN.test(normalised) ? normalised : FALLBACK_CONTENT_TYPE;
}

/** `inbound-email/{replyId}/{attachmentId}`: both ids are server-generated UUIDs. */
export function inboundAttachmentKey(replyId: string, attachmentId: string): string {
  return `${INBOUND_EMAIL_ATTACHMENT_PREFIX}${replyId}/${attachmentId}`;
}

/**
 * The key's LEAF (the attachment id) — the only part of an object key that may be logged: the
 * full key spells out the reply id as well as a usable storage path.
 */
export function inboundAttachmentKeyLeaf(key: string): string {
  return key.slice(key.lastIndexOf('/') + 1);
}

/**
 * Write one inbound-email attachment to private R2.
 *
 * ⚠ PRIVATE BUCKET SPACE, NEVER A PUBLIC URL. Reads happen only through a short-lived presign
 * minted for staff holding `view_request_email_replies`.
 *
 * ⚠ PREFIX-GUARDED. The key is built by `inboundAttachmentKey`, but a write is a credential's
 * worth of power: a key outside the inbound-email space is refused rather than written.
 */
export async function putInboundAttachment(
  key: string,
  bytes: Uint8Array,
  contentType: string
): Promise<void> {
  if (!key.startsWith(INBOUND_EMAIL_ATTACHMENT_PREFIX)) {
    throw new Error('Refusing to write a key outside the inbound-email space');
  }
  await r2Client.send(
    new PutObjectCommand({
      Bucket: R2_BUCKET,
      Key: key,
      Body: bytes,
      ContentType: sanitizeInboundContentType(contentType),
      ContentLength: bytes.byteLength,
    })
  );
}
