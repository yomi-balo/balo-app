'use server';
import 'server-only';

import { headers } from 'next/headers';
import { z } from 'zod';
import type { AuthenticationResponse } from '@workos-inc/node';
import type { ContactLanding } from '@balo/shared/project-requests';
import { clientId, getWorkOS } from '@/lib/auth/config';
import { initiateGoogleOAuth, initiateMicrosoftOAuth } from '@/lib/auth/actions/oauth';
import { log } from '@/lib/logging';
import { completeContactSignIn } from '@/lib/proposal-contact/complete-contact-sign-in';
import { contactLimitExceeded, contactSubjectId } from '@/lib/proposal-contact/contact-rate-limit';
import {
  acceptRefusal,
  errorDetail,
  intentFor,
  landingSchema,
  refuse,
  timezoneSchema,
  tokenSchema,
  type ContactSignInRefusal,
} from '@/lib/proposal-contact/contact-sign-in-shared';
import { setContactIntent } from '@/lib/proposal-contact/contact-intent';
import {
  contactRequestIp,
  resolveLiveContactLink,
} from '@/lib/proposal-contact/resolve-contact-link';
import { contactLandingPath } from '@/lib/proposal-contact/return-to';

export type StartContactOAuthResult = ContactSignInRefusal;
export type SendContactSignInCodeResult = { ok: true } | ContactSignInRefusal;
export type VerifyContactSignInCodeResult = { ok: true; redirectTo: string } | ContactSignInRefusal;

const actionSchema = landingSchema;

const startOAuthSchema = z.object({
  token: tokenSchema,
  action: actionSchema,
  provider: z.enum(['google', 'microsoft']),
  termsAgreed: z.boolean().optional(),
  timezone: timezoneSchema,
});

const verifyCodeSchema = z.object({
  token: tokenSchema,
  code: z
    .string()
    .max(16)
    .transform((value) => value.replaceAll(/\s/g, ''))
    .pipe(z.string().regex(/^\d{6}$/)),
  action: actionSchema,
  termsAgreed: z.boolean().optional(),
  timezone: timezoneSchema,
});

const tokenOnlySchema = z.object({ token: tokenSchema });

/** HTTP status of a WorkOS SDK error, when it carries one. */
function statusOf(error: unknown): number | undefined {
  if (typeof error !== 'object' || error === null || !('status' in error)) return undefined;
  const { status } = error;
  return typeof status === 'number' ? status : undefined;
}

/** WorkOS's own error code (`code`, else `rawData.code`), when the SDK error carries one. */
function workosCodeOf(error: unknown): string | undefined {
  if (typeof error !== 'object' || error === null) return undefined;
  const { code, rawData } = error as { code?: unknown; rawData?: { code?: unknown } };
  const value = code ?? rawData?.code;
  return typeof value === 'string' ? value : undefined;
}

/**
 * WorkOS 4xx codes about the account or its organization, not the code typed. Retrying the code
 * cannot help, so they read as a failed sign-in rather than "That code didn't work".
 */
const ACCOUNT_STATE_CODES: ReadonlySet<string> = new Set([
  'user_suspended',
  'sso_required',
  'mfa_enrollment',
  'mfa_challenge',
  'organization_selection_required',
  'organization_authentication_methods_required',
  'email_verification_required',
]);

/**
 * Start Google or Microsoft sign-in from a contact's proposal link: seal the chosen action into
 * the intent cookie, then redirect to the provider. It returns only on a refusal; on success the
 * redirect leaves the page. Nothing is accepted here.
 */
export async function startContactOAuth(input: {
  token: string;
  action: ContactLanding;
  provider: 'google' | 'microsoft';
  termsAgreed?: boolean;
  timezone?: string | null;
}): Promise<StartContactOAuthResult> {
  const parsed = startOAuthSchema.safeParse(input);
  if (!parsed.success) return refuse('validation');
  const { token, action, provider, termsAgreed, timezone } = parsed.data;

  let landing: string;
  try {
    const resolved = await resolveLiveContactLink(token);
    if (resolved === null) return refuse('link_not_active');
    const refusal = acceptRefusal(resolved, action, termsAgreed);
    if (refusal !== null) return refusal;

    await setContactIntent(intentFor(resolved, token, action, timezone));
    landing = contactLandingPath(action, resolved.request.id, resolved.relationship.id);
  } catch (error) {
    log.error('Contact OAuth start failed', { provider, action, ...errorDetail(error) });
    return refuse('failed');
  }

  // The redirect throws to leave the page, so it runs outside the try.
  if (provider === 'google') await initiateGoogleOAuth(landing);
  else await initiateMicrosoftOAuth(landing);
  return refuse('failed');
}

/**
 * Email a sign-in code to the address the link is bound to. The input has no address field, so a
 * code can only ever go to the bound address. WorkOS sends the email.
 */
export async function sendContactSignInCode(input: {
  token: string;
}): Promise<SendContactSignInCodeResult> {
  const parsed = tokenOnlySchema.safeParse(input);
  if (!parsed.success) return refuse('validation');

  const ipSubject = contactSubjectId(contactRequestIp(await headers()));
  if (await contactLimitExceeded([{ bucket: 'contact-code-send-ip', subject: ipSubject }])) {
    return refuse('rate_limited');
  }

  try {
    const resolved = await resolveLiveContactLink(parsed.data.token);
    if (resolved === null) return refuse('link_not_active');
    const { link } = resolved;
    if (await contactLimitExceeded([{ bucket: 'contact-code-send-link', subject: link.id }])) {
      log.warn('Contact sign-in code rate limited', { linkId: link.id });
      return refuse('rate_limited');
    }

    await getWorkOS().userManagement.createMagicAuth({ email: link.recipientEmail });
    return { ok: true };
  } catch (error) {
    log.error('Contact sign-in code send failed', errorDetail(error));
    return refuse('failed');
  }
}

/** Map a failed code exchange to the refusal the contact sees. */
function codeFailure(error: unknown): ContactSignInRefusal {
  const status = statusOf(error);
  if (status === 429) return refuse('rate_limited');
  const code = workosCodeOf(error);
  if (code !== undefined && ACCOUNT_STATE_CODES.has(code)) return refuse('failed');
  if (status !== undefined && status >= 400 && status < 500) return refuse('invalid_code');
  return refuse('failed');
}

/**
 * Verify the emailed code and sign the contact in: resolve or create their Balo account (an
 * owner invite for the bound address is claimed on creation), seal the session and return the
 * in-app path with the chosen action open.
 */
export async function verifyContactSignInCode(input: {
  token: string;
  code: string;
  action: ContactLanding;
  termsAgreed?: boolean;
  timezone?: string | null;
}): Promise<VerifyContactSignInCodeResult> {
  const parsed = verifyCodeSchema.safeParse(input);
  if (!parsed.success) return refuse('validation');
  const { token, code, action, termsAgreed, timezone } = parsed.data;

  const ipSubject = contactSubjectId(contactRequestIp(await headers()));
  if (await contactLimitExceeded([{ bucket: 'contact-code-verify-ip', subject: ipSubject }])) {
    return refuse('rate_limited');
  }

  const resolved = await resolveLiveContactLink(token).catch((error: unknown) => {
    log.error('Contact sign-in link lookup failed', errorDetail(error));
    return undefined;
  });
  if (resolved === undefined) return refuse('failed');
  if (resolved === null) return refuse('link_not_active');
  const refusal = acceptRefusal(resolved, action, termsAgreed);
  if (refusal !== null) return refusal;

  // The code is six digits: the per-link and per-address windows are what bound guessing it.
  if (
    await contactLimitExceeded([{ bucket: 'contact-code-verify-link', subject: resolved.link.id }])
  ) {
    log.warn('Contact sign-in code verification rate limited', { linkId: resolved.link.id });
    return refuse('rate_limited');
  }

  let authenticated: AuthenticationResponse;
  try {
    authenticated = await getWorkOS().userManagement.authenticateWithMagicAuth({
      clientId,
      email: resolved.link.recipientEmail,
      code,
    });
  } catch (error) {
    const failure = codeFailure(error);
    const workosCode = workosCodeOf(error);
    if (failure.error === 'failed') {
      log.error('Contact sign-in code verification failed', {
        linkId: resolved.link.id,
        workosCode,
        ...errorDetail(error),
      });
    } else {
      log.warn('Contact sign-in code refused', {
        linkId: resolved.link.id,
        reason: failure.error,
        workosCode,
      });
    }
    return failure;
  }

  try {
    const { user } = authenticated;
    if (user.email.toLowerCase() !== resolved.link.recipientEmail.toLowerCase()) {
      log.warn('Contact sign-in code returned a different address', { linkId: resolved.link.id });
      return refuse('failed');
    }
    // A correct code proves the address, so the identity is verified.
    const result = await completeContactSignIn({
      workosUser: {
        id: user.id,
        email: user.email,
        firstName: user.firstName,
        lastName: user.lastName,
        profilePictureUrl: user.profilePictureUrl,
        emailVerified: true,
      },
      accessToken: authenticated.accessToken,
      refreshToken: authenticated.refreshToken,
      method: 'email_code',
      intent: intentFor(resolved, token, action, timezone),
    });
    return result.ok ? result : refuse('account_exists');
  } catch (error) {
    log.error('Contact sign-in completion failed', {
      linkId: resolved.link.id,
      ...errorDetail(error),
    });
    return refuse('failed');
  }
}
