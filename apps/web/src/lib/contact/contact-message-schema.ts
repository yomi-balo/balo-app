import { z } from 'zod';
import { CONTACT_FIELD_LIMITS, CONTACT_TOPICS } from '@balo/shared/contact';

/**
 * BAL-717 — the public contact form's input contract, shared by the client (field errors before
 * a round trip) and the submit action (the trust boundary). Not a `'use server'` module, so the
 * browser bundle can import it.
 *
 * ⚠ `company` and `message` lose NUL (`\u0000`) before they are trimmed and measured.
 *
 * ⚠ `name` is stripped of control and format characters (`\p{Cc}\p{Cf}`) BEFORE it is
 * validated: it becomes the notification's From display name, and the API's `senderDisplayName`
 * refuses exactly those characters. Cleaning here means a hostile or pasted name can never turn a
 * stored message into a lost email.
 */

const { nameMax, companyMax, messageMin, messageMax, emailMax } = CONTACT_FIELD_LIMITS;

export const CONTACT_FIELDS = ['topic', 'name', 'email', 'company', 'message'] as const;
export type ContactField = (typeof CONTACT_FIELDS)[number];

export const CONTACT_FIELD_ERRORS = {
  topic: 'Choose what this is about.',
  name: 'Tell us your name.',
  nameTooLong: `Keep your name to ${nameMax} characters or fewer.`,
  email: 'Enter a valid email address.',
  company: `Keep this to ${companyMax} characters or fewer.`,
  messageShort: `Add a little more detail (at least ${messageMin} characters).`,
  messageLong: `Keep your message to ${messageMax} characters or fewer.`,
} as const;

const CONTROL_AND_FORMAT_CHARS = /[\p{Cc}\p{Cf}]/gu;

/** Postgres text cannot store NUL; one in a company or message would turn the insert into a 500. */
function stripNul(value: string): string {
  return value.replaceAll('\u0000', '');
}

export const contactMessageSchema = z.object({
  topic: z.enum(CONTACT_TOPICS, { error: CONTACT_FIELD_ERRORS.topic }),
  name: z
    .string()
    .transform((value) => value.replaceAll(CONTROL_AND_FORMAT_CHARS, '').trim())
    .pipe(
      z.string().min(1, CONTACT_FIELD_ERRORS.name).max(nameMax, CONTACT_FIELD_ERRORS.nameTooLong)
    ),
  email: z
    .string()
    .trim()
    .toLowerCase()
    .pipe(z.email(CONTACT_FIELD_ERRORS.email).max(emailMax, CONTACT_FIELD_ERRORS.email)),
  company: z
    .string()
    .transform((value) => stripNul(value).trim())
    .pipe(
      z
        .string()
        .max(companyMax, CONTACT_FIELD_ERRORS.company)
        .transform((value) => (value.length === 0 ? null : value))
    ),
  message: z
    .string()
    .transform((value) => stripNul(value).trim())
    .pipe(
      z
        .string()
        .min(messageMin, CONTACT_FIELD_ERRORS.messageShort)
        .max(messageMax, CONTACT_FIELD_ERRORS.messageLong)
    ),
  /** The honeypot. A real visitor never sees the field, so it is always blank. */
  bot_trap: z.string().optional(),
});

/** What the form posts: raw strings, before parsing. */
export type ContactMessageInput = z.input<typeof contactMessageSchema>;
export type ParsedContactMessage = z.output<typeof contactMessageSchema>;

export type ContactFieldErrors = Partial<Record<ContactField, string>>;

export type ContactMessageResult =
  | { ok: true }
  | {
      ok: false;
      error: 'validation' | 'rate_limited' | 'failed';
      fieldErrors?: ContactFieldErrors;
    };

/** The first message per field from a failed parse. */
export function contactFieldErrors(error: z.ZodError): ContactFieldErrors {
  const errors: ContactFieldErrors = {};
  for (const issue of error.issues) {
    const [key] = issue.path;
    if (typeof key !== 'string') continue;
    const field = CONTACT_FIELDS.find((candidate) => candidate === key);
    if (field !== undefined && errors[field] === undefined) errors[field] = issue.message;
  }
  return errors;
}
