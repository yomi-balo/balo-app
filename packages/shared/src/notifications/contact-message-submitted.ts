/**
 * `contact.message_submitted` — the internal "someone used the contact form" email.
 *
 * ⚠ DEFINED ONCE, HERE, and re-exported from `./index`. Both apps import it: the web submit
 * action publishes it and the api's notification layer types it. A payload declared in each app
 * lets the two copies drift while both compile.
 *
 * External `email_address` recipient with the same deliberate PII-in-queue exception as
 * `proposal.sent_to_contact`: the payload carries the display fields so the engine needs no
 * hydration. `recipientEmail` is always `CONTACT_INBOX_EMAIL`; the api's Zod arm pins it.
 *
 * PURE. No I/O.
 *
 * ⚠ NO `.js` EXTENSIONS ON RELATIVE IMPORTS IN `packages/shared`. EVER.
 */
import { CONTACT_INBOX_EMAIL, type ContactTopic } from '../contact';

/**
 * `correlationId` IS THE `contact_messages.id` — unique per stored message, so the dispatcher's
 * jobId never dedupes two messages against each other. `senderIdentity` makes the From display
 * name "<sender> via Balo" and Reply-To the sender's address; the From address stays Balo's.
 */
export interface ContactMessageSubmittedPayload {
  correlationId: string;
  recipientEmail: string;
  senderIdentity: { displayName: string; replyToAddress: string };
  topic: ContactTopic;
  senderName: string;
  senderEmail: string;
  company: string | null;
  message: string;
}

export interface BuildContactMessageSubmittedPayloadInput {
  contactMessageId: string;
  topic: ContactTopic;
  name: string;
  email: string;
  company: string | null;
  message: string;
}

const DISPLAY_NAME_SUFFIX = ' via Balo';
const DISPLAY_NAME_MAX = 120;
const DISPLAY_NAME_UNSAFE = /[@<>"]/g;
const DISPLAY_NAME_FALLBACK = 'Someone';

/**
 * The From display name for a visitor-typed name. The name is untrusted: left bare it could read
 * as an address or as a Balo teammate, so `@ < > "` are dropped and the suffix says the message
 * came through Balo. Always within the api's 120-character cap.
 */
function senderDisplayName(name: string): string {
  const collapsed = name
    .replaceAll(DISPLAY_NAME_UNSAFE, '')
    .split(/\s+/)
    .filter((part) => part.length > 0)
    .join(' ');
  // Cut by code point within the UTF-16 budget the api counts, so an emoji is never split.
  const budget = DISPLAY_NAME_MAX - DISPLAY_NAME_SUFFIX.length;
  let used = 0;
  const kept: string[] = [];
  for (const char of collapsed) {
    used += char.length;
    if (used > budget) break;
    kept.push(char);
  }
  const safe = kept.join('').trim();
  return `${safe.length === 0 ? DISPLAY_NAME_FALLBACK : safe}${DISPLAY_NAME_SUFFIX}`;
}

/** The ONE mapping from a stored contact message to its notification payload. */
export function buildContactMessageSubmittedPayload(
  input: BuildContactMessageSubmittedPayloadInput
): ContactMessageSubmittedPayload {
  return {
    correlationId: input.contactMessageId,
    recipientEmail: CONTACT_INBOX_EMAIL,
    senderIdentity: { displayName: senderDisplayName(input.name), replyToAddress: input.email },
    topic: input.topic,
    senderName: input.name,
    senderEmail: input.email,
    company: input.company,
    message: input.message,
  };
}
