'use server';

import 'server-only';

import { headers } from 'next/headers';
import { after } from 'next/server';
import { z } from 'zod';
import type { AuthenticationResponse } from '@workos-inc/node';
import { usersRepository } from '@balo/db';
import { clientId, getWorkOS } from '@/lib/auth/config';
import { AccountExistsError } from '@/lib/auth/errors';
import { establishSession } from '@/lib/auth/establish-session';
import { resolveExistingAccount } from '@/lib/auth/create-account';
import { magicAuthFailure, signInCodeSchema, workosCodeOf } from '@/lib/auth/magic-auth';
import { onboardingUrlFor } from '@/lib/auth/onboarding-return-to';
import { isValidReturnTo } from '@/lib/auth/route-config';
import { AUTH_SERVER_EVENTS, trackServerAndFlush } from '@/lib/analytics/server';
import { log, errorMessage } from '@/lib/logging';
import { contactLimitExceeded, contactSubjectId } from '@/lib/proposal-contact/contact-rate-limit';
import { contactRequestIp } from '@/lib/proposal-contact/resolve-contact-link';

export type SendSignInCodeResult =
  | { ok: true }
  | { ok: false; error: 'validation' | 'rate_limited' };

export type VerifySignInCodeError =
  | 'validation'
  | 'rate_limited'
  | 'invalid_code'
  | 'no_account'
  | 'account_exists'
  | 'failed';

export type VerifySignInCodeResult =
  | {
      ok: true;
      /** Where to send the browser, or null to stay on the page. */
      redirectTo: string | null;
      userId: string;
      email: string;
      activeMode: 'client' | 'expert';
      platformRole: 'user' | 'admin' | 'super_admin';
      needsOnboarding: boolean;
    }
  | { ok: false; error: VerifySignInCodeError };

const emailSchema = z.string().trim().toLowerCase().email().max(320);

const sendSchema = z.object({ email: emailSchema });

const verifySchema = z.object({
  email: emailSchema,
  code: signInCodeSchema,
  // A bad return path never refuses the sign-in: it is dropped below.
  returnTo: z.string().max(2048).optional().catch(undefined),
});

function failure(error: VerifySignInCodeError): VerifySignInCodeResult {
  return { ok: false, error };
}

/**
 * Email a sign-in code to an existing account. Every address that passes the rate limit gets the
 * same `{ ok: true }` in the same time: the lookup and the WorkOS send run after the response, so
 * nothing says whether an account exists. WorkOS sends the email.
 */
export async function sendSignInCodeAction(input: {
  email: string;
}): Promise<SendSignInCodeResult> {
  const parsed = sendSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: 'validation' };
  const { email } = parsed.data;

  const ipSubject = contactSubjectId(contactRequestIp(await headers()));
  const emailSubject = contactSubjectId(email);
  const refused = await contactLimitExceeded([
    { bucket: 'sign-in-code-send-ip', subject: ipSubject },
    { bucket: 'sign-in-code-send-email', subject: emailSubject },
    { bucket: 'sign-in-code-send-email-day', subject: emailSubject },
  ]);
  if (refused) {
    log.warn('Sign-in code request rate limited');
    return { ok: false, error: 'rate_limited' };
  }

  after(async () => {
    try {
      const candidate = await usersRepository.findSignInCandidateByEmail(email);
      if (candidate === undefined) {
        log.info('Sign-in code requested for an address with no active account');
        return;
      }
      await getWorkOS().userManagement.createMagicAuth({ email });
    } catch (error) {
      log.error('Sign-in code send failed', { error: errorMessage(error) });
    }
  });

  return { ok: true };
}

/** Exchange the emailed code with WorkOS, mapping a refusal to the result the person sees. */
async function exchangeCode(
  email: string,
  code: string
): Promise<AuthenticationResponse | VerifySignInCodeResult> {
  try {
    return await getWorkOS().userManagement.authenticateWithMagicAuth({ clientId, email, code });
  } catch (error) {
    const reason = magicAuthFailure(error);
    const workosCode = workosCodeOf(error);
    if (reason === 'failed') {
      log.error('Sign-in code verification failed', { workosCode, error: errorMessage(error) });
    } else {
      log.warn('Sign-in code refused', { reason, workosCode });
    }
    return failure(reason);
  }
}

function isAuthenticationResponse(
  value: AuthenticationResponse | VerifySignInCodeResult
): value is AuthenticationResponse {
  return 'accessToken' in value;
}

/**
 * Verify an emailed sign-in code and sign the account in. It resolves an account that already
 * exists and never creates one: a code for an address with no account answers `no_account`.
 */
export async function verifySignInCodeAction(input: {
  email: string;
  code: string;
  returnTo?: string;
}): Promise<VerifySignInCodeResult> {
  const parsed = verifySchema.safeParse(input);
  if (!parsed.success) return failure('validation');
  const { email, code } = parsed.data;
  const returnTo =
    parsed.data.returnTo !== undefined && isValidReturnTo(parsed.data.returnTo)
      ? parsed.data.returnTo
      : null;

  const ipSubject = contactSubjectId(contactRequestIp(await headers()));
  const emailSubject = contactSubjectId(email);
  const refused = await contactLimitExceeded([
    { bucket: 'sign-in-code-verify-ip', subject: ipSubject },
    { bucket: 'sign-in-code-verify-email', subject: emailSubject },
    { bucket: 'sign-in-code-verify-email-day', subject: emailSubject },
  ]);
  if (refused) {
    log.warn('Sign-in code verification rate limited');
    return failure('rate_limited');
  }

  const exchanged = await exchangeCode(email, code);
  if (!isAuthenticationResponse(exchanged)) return exchanged;
  const { user, accessToken, refreshToken } = exchanged;

  try {
    if (user.email.toLowerCase() !== email) {
      log.warn('Sign-in code returned a different address', { workosUserId: user.id });
      return failure('failed');
    }

    // Read the account's standing before resolving it: resolving links the identity and syncs the
    // profile, and an inactive account must not be written to.
    const existing =
      (await usersRepository.findByWorkosId(user.id)) ??
      (await usersRepository.findByEmail(user.email));
    if (existing !== undefined && existing.status !== 'active') {
      log.warn('Sign-in code refused for an inactive account', {
        userId: existing.id,
        status: existing.status,
      });
      return failure('failed');
    }

    // A correct code proves the address, so the identity is verified.
    const account = await resolveExistingAccount({
      id: user.id,
      email: user.email,
      firstName: user.firstName,
      lastName: user.lastName,
      profilePictureUrl: user.profilePictureUrl,
      emailVerified: true,
    });
    if (account === null) {
      log.warn('Sign-in code verified for an address with no account', { workosUserId: user.id });
      return failure('no_account');
    }
    await establishSession(account, accessToken, refreshToken);
    if (account.didRelink) {
      trackServerAndFlush(AUTH_SERVER_EVENTS.AUTH_RELINK, {
        distinct_id: account.user.id,
        method: 'otp',
      });
    }

    usersRepository.touch(account.user.id).catch((error: unknown) => {
      log.warn('Failed to update last active timestamp', {
        userId: account.user.id,
        error: errorMessage(error),
      });
    });
    log.info('Signed in with an email code', { userId: account.user.id });

    const needsOnboarding = account.user.onboardingCompleted === false;
    return {
      ok: true,
      redirectTo: needsOnboarding ? onboardingUrlFor(returnTo) : returnTo,
      userId: account.user.id,
      email: account.user.email,
      activeMode: account.user.activeMode,
      platformRole: account.user.platformRole,
      needsOnboarding,
    };
  } catch (error) {
    if (error instanceof AccountExistsError) {
      trackServerAndFlush(AUTH_SERVER_EVENTS.AUTH_CONFLICT, {
        distinct_id: error.existingUserId,
        method: 'otp',
      });
      log.warn('Sign-in code: email owned by a different identity — conflict', {
        existingUserId: error.existingUserId,
      });
      return failure('account_exists');
    }
    log.error('Sign-in code completion failed', { error: errorMessage(error) });
    return failure('failed');
  }
}
