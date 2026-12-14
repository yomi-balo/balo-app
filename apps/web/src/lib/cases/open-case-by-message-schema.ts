import { z } from 'zod';
import { MESSAGE_MAX_TEXT } from '@balo/shared/rich-text';

/**
 * The open-case-by-message input contract, shared by the composer (client-side field errors) and
 * `openCaseByMessageAction` (the authoritative parse). Not a `'use server'` module: a Server
 * Action file may export only async functions, and the composer needs these values too.
 *
 * Lengths are plain characters. `MESSAGE_MAX_TEXT` is checked server-side on the sanitised text;
 * the schema's own message bound is a coarse cap on the raw payload.
 */
export const OPEN_CASE_TITLE_MIN = 6;
export const OPEN_CASE_TITLE_MAX = 120;
export const OPEN_CASE_MESSAGE_MIN = 20;
export const OPEN_CASE_MESSAGE_MAX = MESSAGE_MAX_TEXT;
const OPEN_CASE_MESSAGE_RAW_MAX = 20000;

export const openCaseByMessageSchema = z
  .object({
    expertProfileId: z.uuid(),
    title: z.string().trim().min(OPEN_CASE_TITLE_MIN).max(OPEN_CASE_TITLE_MAX),
    message: z.string().max(OPEN_CASE_MESSAGE_RAW_MAX),
    nonce: z.uuid(),
  })
  .strict();

export type OpenCaseByMessageInput = z.infer<typeof openCaseByMessageSchema>;

export interface OpenCaseByMessageFieldErrors {
  title?: string;
  message?: string;
}

/**
 * Field-level validation for the composer. `firstName` names the expert in the message error.
 * Returns an empty object when both fields pass.
 */
export function validateOpenCaseFields(
  fields: { title: string; message: string },
  firstName: string
): OpenCaseByMessageFieldErrors {
  const errors: OpenCaseByMessageFieldErrors = {};
  if (fields.title.trim().length < OPEN_CASE_TITLE_MIN) {
    errors.title = 'Add a short line about what you need help with.';
  }
  const messageLength = fields.message.trim().length;
  if (messageLength < OPEN_CASE_MESSAGE_MIN) {
    errors.message = `Add a little more for ${firstName}. A couple of sentences is plenty.`;
  } else if (messageLength > OPEN_CASE_MESSAGE_MAX) {
    errors.message = `Keep your message under ${OPEN_CASE_MESSAGE_MAX} characters.`;
  }
  return errors;
}

export type OpenCaseByMessageFailureCode =
  | 'invalid_request'
  | 'onboarding_required'
  | 'impersonation_refused'
  | 'no_company'
  | 'company_selection_required'
  | 'expert_unavailable'
  | 'cannot_message_self'
  | 'rate_limited'
  | 'failed';

export type OpenCaseByMessageResult =
  | { ok: true; engagementId: string; bookable: boolean }
  | { ok: false; code: OpenCaseByMessageFailureCode };

/** What the composer shows for each refusal. Gender-neutral; names no internal state. */
export const OPEN_CASE_FAILURE_COPY: Record<OpenCaseByMessageFailureCode, string> = {
  invalid_request: 'Check your message and try again.',
  onboarding_required: 'Finish setting up your account before sending a message.',
  impersonation_refused: 'Messages cannot be sent while viewing as another user.',
  no_company: 'Join or create a company to message an expert.',
  company_selection_required: 'Switch to the company you’re messaging for.',
  expert_unavailable: 'This expert can’t be messaged right now.',
  cannot_message_self: 'You can’t message yourself.',
  rate_limited: 'You’ve sent a lot of messages today. Try again tomorrow.',
  failed: 'Something went wrong sending your message. Please try again.',
};
