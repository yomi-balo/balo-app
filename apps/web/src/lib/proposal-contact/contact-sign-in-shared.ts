import 'server-only';

import { z } from 'zod';
import { CONTACT_LANDINGS, type ContactLanding } from '@balo/shared/project-requests';
import type { ContactIntent } from './contact-intent';
import type { ResolvedContactLink } from './resolve-contact-link';

export type ContactSignInError =
  | 'validation'
  | 'link_not_active'
  | 'terms_required'
  | 'not_open'
  | 'rate_limited'
  | 'invalid_code'
  | 'account_exists'
  | 'sign_in_required'
  | 'not_allowed'
  | 'join_unavailable'
  | 'failed';

export interface ContactSignInRefusal {
  ok: false;
  error: ContactSignInError;
  message: string;
}

const MESSAGES: Record<ContactSignInError, string> = {
  validation: 'Something looks off. Check the details and try again.',
  link_not_active: 'This link has stopped working. Ask for a fresh one and try again.',
  terms_required: 'Tick the box above first.',
  not_open: 'This proposal is no longer open to accept.',
  rate_limited: 'Too many tries. Wait a minute, then try again.',
  invalid_code: "That code didn't work. Check it, or send a new one.",
  account_exists: 'An account with this email already exists. Sign in with your original method.',
  sign_in_required: 'Sign in to continue.',
  not_allowed: "This proposal is for the company's team. You can still read it.",
  join_unavailable: "You've joined, but we couldn't open that workspace just now. Try again.",
  failed: 'We could not sign you in. Try again.',
};

/** The refusal a contact sign-in action returns for `error`, with its copy. */
export function refuse(error: ContactSignInError): ContactSignInRefusal {
  return { ok: false, error, message: MESSAGES[error] };
}

export const tokenSchema = z.string().min(32).max(128);
export const landingSchema = z.enum(CONTACT_LANDINGS);
export const timezoneSchema = z.string().max(64).nullish();

/**
 * An accept needs the terms ticked (the tick gates the sign-in buttons; the server refuses to
 * start an accept sign-in without it) and a proposal that is still open to accept.
 */
export function acceptRefusal(
  resolved: ResolvedContactLink,
  action: ContactLanding,
  termsAgreed: boolean | undefined
): ContactSignInRefusal | null {
  if (action !== 'accept') return null;
  if (termsAgreed !== true) return refuse('terms_required');
  if (resolved.proposal.status !== 'submitted') return refuse('not_open');
  return null;
}

/** The intent a contact sign-in for `action` on the resolved link carries. */
export function intentFor(
  resolved: ResolvedContactLink,
  token: string,
  action: ContactLanding,
  timezone: string | null | undefined
): ContactIntent {
  return {
    v: 1,
    linkId: resolved.link.id,
    requestId: resolved.request.id,
    relationshipId: resolved.relationship.id,
    companyId: resolved.request.companyId,
    recipientEmail: resolved.link.recipientEmail.toLowerCase(),
    action,
    timezone: timezone ?? null,
    token,
  };
}

/** The message and stack of a caught value, for a log line. */
export function errorDetail(error: unknown): { error: string; stack: string | undefined } {
  return {
    error: error instanceof Error ? error.message : String(error),
    stack: error instanceof Error ? error.stack : undefined,
  };
}
