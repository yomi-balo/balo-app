/**
 * The Zod boundary for Brevo's inbound-parsing webhook body. Vendor shapes are asserted here and
 * nowhere else in the feature; every other module reads the normalised {@link InboundItem}.
 *
 * Brevo's docs and its own sample disagree in two places, so both shapes parse:
 *   - the score is documented as `Spam.Score` but the sample carries a top-level `SpamScore`;
 *   - `Recipients` is typed `Mailbox[]` but the sample shows `string[]`.
 *
 * Unknown keys are stripped (Zod's default): nothing downstream may read a field this file has
 * not named. No regex: addresses are picked apart with `indexOf` / `slice`.
 *
 * Parsing is lenient where a bad value costs only that value: a header whose value is not a string
 * (or array of strings) is dropped, an attachment with a bad shape is dropped on its own
 * (`ContentLength` also accepts a numeric string), and a `SentAtDate` that is not a usable past
 * time becomes `null`. An item is skipped only when a core field
 * (`MessageId`, `From`, the recipient lists) is invalid.
 */
import { z } from 'zod';

export const MAX_INBOUND_ITEMS = 50;

/** A sent time further ahead of the clock than this is a wrong clock, not a time to show. */
export const MAX_SENT_AT_CLOCK_SKEW_MS = 5 * 60 * 1000;

const mailboxSchema = z.union([
  z.string(),
  z.object({ Address: z.string().nullish(), Name: z.string().nullish() }),
]);
const mailboxListSchema = z.array(mailboxSchema).nullish();

const attachmentSchema = z.object({
  Name: z.string().nullish(),
  ContentType: z.string().nullish(),
  ContentLength: z.coerce.number().nullish(),
  DownloadToken: z.string().nullish(),
});

const headerValueSchema = z.union([z.string(), z.array(z.string())]);

const scoreSchema = z.union([z.number(), z.string()]).nullish();

const itemSchema = z.object({
  MessageId: z.string().min(1),
  From: mailboxSchema.nullish(),
  Recipients: mailboxListSchema,
  To: mailboxListSchema,
  Cc: mailboxListSchema,
  Subject: z.string().nullish(),
  ExtractedMarkdownMessage: z.string().nullish(),
  RawTextBody: z.string().nullish(),
  SpamScore: scoreSchema,
  // Read leniently by `readSentAt`: anything unusable is `null`, never a skipped item.
  SentAtDate: z.unknown(),
  Spam: z.object({ Score: scoreSchema }).nullish(),
  // Read leniently by `readAttachments` / `readHeaders`: a bad attachment or header drops that one
  // entry, never the reply.
  Attachments: z.unknown(),
  Headers: z.unknown(),
});

const envelopeSchema = z.object({
  items: z.array(z.unknown()).min(1).max(MAX_INBOUND_ITEMS),
});

export interface InboundAttachmentInfo {
  name: string;
  contentType: string;
  contentLength: number;
  /** `null` when Brevo sent none; the attachment job then fails the row. */
  downloadToken: string | null;
}

/** One parsed inbound email, every field normalised. */
export interface InboundItem {
  messageId: string;
  /** Lowercased and trimmed; `''` when the payload carried no sender. */
  fromAddress: string;
  fromName: string | null;
  /** `Recipients ∪ To ∪ Cc`, lowercased, in payload order, de-duplicated. */
  recipients: string[];
  subject: string | null;
  /** `ExtractedMarkdownMessage`, else `RawTextBody`, else `''` (uncapped; the filer caps it). */
  text: string;
  /** `null` when the payload carried no usable score. */
  spamScore: number | null;
  /** The sender's `SentAtDate`; `null` when missing, unparseable or ahead of the clock. */
  sentAt: Date | null;
  attachments: InboundAttachmentInfo[];
  headers: Record<string, string | string[]>;
}

export type ParsedInboundPayload = { items: InboundItem[]; skipped: number } | null;

type Mailbox = z.infer<typeof mailboxSchema>;

/** The address inside `Name <addr>`, or the string itself, lowercased and trimmed. */
function addressOf(value: string): string {
  const open = value.lastIndexOf('<');
  const close = value.lastIndexOf('>');
  const inner = open !== -1 && close > open ? value.slice(open + 1, close) : value;
  return inner.trim().toLowerCase();
}

function mailboxAddress(mailbox: Mailbox): string {
  return typeof mailbox === 'string' ? addressOf(mailbox) : addressOf(mailbox.Address ?? '');
}

function mailboxName(mailbox: Mailbox | null | undefined): string | null {
  if (mailbox === null || mailbox === undefined || typeof mailbox === 'string') return null;
  const name = mailbox.Name?.trim();
  return name === undefined || name === '' ? null : name;
}

function toScore(value: string | number | null | undefined): number | null {
  if (value === null || value === undefined) return null;
  const score = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(score) ? score : null;
}

function collectRecipients(item: z.infer<typeof itemSchema>): string[] {
  const all = [...(item.Recipients ?? []), ...(item.To ?? []), ...(item.Cc ?? [])]
    .map(mailboxAddress)
    .filter((address) => address !== '');
  return [...new Set(all)];
}

/**
 * Brevo's `SentAtDate` as a date. `null` for anything that is not a string naming an instant after
 * the epoch and no more than {@link MAX_SENT_AT_CLOCK_SKEW_MS} ahead of `now`.
 */
function readSentAt(raw: unknown, now: Date): Date | null {
  if (typeof raw !== 'string') return null;
  const time = Date.parse(raw);
  if (!Number.isFinite(time) || time <= 0) return null;
  if (time > now.getTime() + MAX_SENT_AT_CLOCK_SKEW_MS) return null;
  return new Date(time);
}

/** Each attachment parsed on its own; one with a bad shape is dropped, the rest are kept. */
function readAttachments(raw: unknown): InboundAttachmentInfo[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((entry: unknown) => {
    const parsed = attachmentSchema.safeParse(entry);
    if (!parsed.success) return [];
    return [
      {
        name: parsed.data.Name ?? '',
        contentType: parsed.data.ContentType ?? '',
        contentLength: parsed.data.ContentLength ?? 0,
        downloadToken: parsed.data.DownloadToken ?? null,
      },
    ];
  });
}

/** Header values that are not a string or an array of strings are dropped; the rest are kept. */
function readHeaders(raw: unknown): Record<string, string | string[]> {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return {};
  const kept: [string, string | string[]][] = [];
  for (const [name, value] of Object.entries(raw)) {
    const parsed = headerValueSchema.safeParse(value);
    if (parsed.success) kept.push([name, parsed.data]);
  }
  return Object.fromEntries(kept);
}

function normaliseItem(item: z.infer<typeof itemSchema>, now: Date): InboundItem {
  const extracted = item.ExtractedMarkdownMessage?.trim() ?? '';
  const raw = item.RawTextBody?.trim() ?? '';
  return {
    messageId: item.MessageId,
    fromAddress: item.From === null || item.From === undefined ? '' : mailboxAddress(item.From),
    fromName: mailboxName(item.From),
    recipients: collectRecipients(item),
    subject: item.Subject ?? null,
    text: extracted === '' ? raw : extracted,
    spamScore: toScore(item.SpamScore ?? item.Spam?.Score),
    sentAt: readSentAt(item.SentAtDate, now),
    attachments: readAttachments(item.Attachments),
    headers: readHeaders(item.Headers),
  };
}

/**
 * Parse the webhook body. `null` when the envelope is not `{ items: [1..50] }` (the route answers
 * 400). A single malformed item is skipped and counted, never fatal to the batch.
 */
export function parseBrevoInboundPayload(
  body: unknown,
  now: Date = new Date()
): ParsedInboundPayload {
  const envelope = envelopeSchema.safeParse(body);
  if (!envelope.success) return null;
  const items: InboundItem[] = [];
  let skipped = 0;
  for (const candidate of envelope.data.items) {
    const parsed = itemSchema.safeParse(candidate);
    if (parsed.success) {
      items.push(normaliseItem(parsed.data, now));
    } else {
      skipped += 1;
    }
  }
  return { items, skipped };
}
