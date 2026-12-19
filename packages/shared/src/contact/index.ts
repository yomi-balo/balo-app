/**
 * BAL-717 — the public contact form's shared vocabulary: the inbox every message is sent to, the
 * topic tuple and its labels, and the field limits.
 *
 * ⚠ ZERO IMPORTS. `@balo/db` restates `CONTACT_TOPICS` as a pgEnum (`@balo/shared` must not import
 * `@balo/db`), and a compile-time pin in `schema/contact-messages.ts` keeps the two in step. The
 * constants do not live in `@balo/shared/marketing`, which declares itself zero-import.
 */

/** The ONE home of the contact inbox address — the page's mailto link and the notification's recipient. */
export const CONTACT_INBOX_EMAIL = 'support@balo.expert';

export const CONTACT_TOPICS = ['help', 'ae', 'expert', 'other'] as const;
export type ContactTopic = (typeof CONTACT_TOPICS)[number];

export const CONTACT_TOPIC_LABELS: Record<ContactTopic, string> = {
  help: 'Getting Salesforce help',
  ae: 'I’m a Salesforce AE',
  expert: 'Joining as an expert',
  other: 'Something else',
};

export const CONTACT_FIELD_LIMITS = {
  nameMax: 120,
  companyMax: 160,
  messageMin: 10,
  messageMax: 4000,
  emailMax: 254,
} as const;
