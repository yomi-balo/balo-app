import type { EmailAttachmentSpec, ProposalSenderIdentity } from '@balo/shared/notifications';
import type { CalendarInviteSpec } from '../calendar-invite-spec.js';
import type { SmsRecipientSide } from '../engine/rules.js';

interface DeliveryPayloadBase {
  recipientId: string;
  /**
   * SMS rules only: copied from the rule by the dispatcher. The SMS adapter requires client SMS
   * consent unless this is `'expert'`; a missing side counts as `'client'` (fails closed).
   */
  recipientSide?: SmsRecipientSide;
  /**
   * Literal recipient email, set only for non-user recipients (e.g. the `admin`
   * ops inbox). When present, the email channel uses it directly and bypasses the
   * `usersRepository.findById` lookup.
   */
  recipientEmail?: string;
  template: string;
  event: string;
  data: Record<string, unknown>;
  payload: Record<string, unknown>;
}

/** STANDARD class — the Brevo transactional API, optional R2 attachments. */
interface StandardDeliveryPayload extends DeliveryPayloadBase {
  /**
   * BAL-386: optional email attachments carried from the event payload. The email
   * adapter resolves each spec's bytes (from R2) at send time — the BullMQ payload
   * stays light. Forwarded by the dispatcher from `context.payload.attachments`.
   */
  attachments?: EmailAttachmentSpec[];
  /**
   * BAL-694: the From display name and the Balo user whose address becomes Reply-To, carried from
   * the event payload. Only the standard email adapter reads it; without it the sender is plain
   * "Balo" and there is no Reply-To. Never on the calendar class.
   */
  senderIdentity?: ProposalSenderIdentity;
  calendarInvite?: never;
}

/**
 * CALENDAR class (BAL-475) — the Brevo SMTP relay, nodemailer `icalEvent`.
 *
 * ⚠ NO OTHER ATTACHMENTS, BY TYPE (ADR-1044 Ruling 4 guardrail 2) — `attachments` is
 * unrepresentable on this arm, not merely unused, so a calendar-class message can never carry
 * one. BullMQ job data is untyped JSON at runtime, so the channel ALSO enforces this at runtime
 * (`channels/calendar-invite-delivery.ts` step 0).
 */
interface CalendarDeliveryPayload extends DeliveryPayloadBase {
  calendarInvite: CalendarInviteSpec;
  attachments?: never;
  senderIdentity?: never;
}

export type DeliveryPayload = StandardDeliveryPayload | CalendarDeliveryPayload;

export interface DeliveryResult {
  success: boolean;
  provider: string;
  providerMessageId?: string;
  error?: string;
}
