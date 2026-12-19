'use server';

import 'server-only';

import { headers } from 'next/headers';
import { contactMessagesRepository } from '@balo/db';
import { buildContactMessageSubmittedPayload } from '@balo/shared/notifications';
import { getCurrentUser } from '@/lib/auth/session';
import {
  contactFieldErrors,
  contactMessageSchema,
  type ContactMessageInput,
  type ContactMessageResult,
} from '@/lib/contact/contact-message-schema';
import { errorMessage, log } from '@/lib/logging';
import { publishNotificationEvent } from '@/lib/notifications/publish';
import { contactLimitExceeded, contactSubjectId } from '@/lib/proposal-contact/contact-rate-limit';
import { contactRequestIp } from '@/lib/proposal-contact/resolve-contact-link';

/**
 * The one subject of the form-wide bucket: every message spends the same counter, so a flood that
 * rotates IPs and addresses still hits a ceiling. It bounds volume only. Per-/64 IPv6 grouping and
 * a Turnstile challenge are follow-ups.
 */
const GLOBAL_SUBJECT = contactSubjectId('contact-message-global:all');

/** The signed-in user's id, or null. Never required: a failed session read stores the message anonymously. */
async function currentUserId(): Promise<string | null> {
  try {
    return (await getCurrentUser())?.id ?? null;
  } catch (error) {
    log.warn('Contact form session read failed', { error: errorMessage(error) });
    return null;
  }
}

/**
 * BAL-717 — the public contact form. Anyone may call it, signed in or not; the session is read
 * only to record who sent a message.
 *
 * Order matters: a non-object payload is refused, then a filled honeypot returns success before
 * any counter is spent, so a bot learns nothing. Then validate, then spend the per-IP, per-address
 * and form-wide counters, then store the
 * row, then publish `contact.message_submitted` (fire-and-forget: the row is the durable copy).
 *
 * ⚠ NEVER LOG the name, email, company or message — only the topic and whether the sender was
 * signed in.
 */
export async function submitContactMessage(
  input: ContactMessageInput
): Promise<ContactMessageResult> {
  // A server action receives whatever the client posts, whatever its TypeScript type says.
  if (typeof input !== 'object' || input === null) {
    return { ok: false, error: 'validation' };
  }

  if (typeof input.bot_trap === 'string' && input.bot_trap.trim().length > 0) {
    log.info('Contact form honeypot tripped');
    return { ok: true };
  }

  const parsed = contactMessageSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: 'validation', fieldErrors: contactFieldErrors(parsed.error) };
  }
  const { topic, name, email, company, message } = parsed.data;

  const refused = await contactLimitExceeded([
    { bucket: 'contact-message-ip', subject: contactSubjectId(contactRequestIp(await headers())) },
    { bucket: 'contact-message-email', subject: contactSubjectId(email) },
    { bucket: 'contact-message-global', subject: GLOBAL_SUBJECT },
  ]);
  if (refused) {
    log.warn('Contact message rate limited', { topic });
    return { ok: false, error: 'rate_limited' };
  }

  const userId = await currentUserId();
  const signedIn = userId !== null;

  let contactMessageId: string;
  try {
    const stored = await contactMessagesRepository.create({
      topic,
      name,
      email,
      company,
      message,
      userId,
    });
    contactMessageId = stored.id;
  } catch (error) {
    log.error('Contact message store failed', {
      topic,
      signedIn,
      error: errorMessage(error),
      stack: error instanceof Error ? error.stack : undefined,
    });
    return { ok: false, error: 'failed' };
  }

  log.info('Contact message received', { contactMessageId, topic, signedIn });

  publishNotificationEvent(
    'contact.message_submitted',
    buildContactMessageSubmittedPayload({ contactMessageId, topic, name, email, company, message })
  ).catch((error: unknown) => {
    log.error('Contact message publish failed', { contactMessageId, error: errorMessage(error) });
  });

  return { ok: true };
}
