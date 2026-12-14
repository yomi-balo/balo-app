import { NextRequest, NextResponse } from 'next/server';
import { usersRepository } from '@balo/db';
import { getWorkOS, clientId } from '@/lib/auth/config';
import { isValidReturnTo } from '@/lib/auth/validation';
import { onboardingUrlFor } from '@/lib/auth/onboarding-return-to';
import { AccountExistsError } from '@/lib/auth/errors';
import { log } from '@/lib/logging';
import { trackServerAndFlush, AUTH_SERVER_EVENTS } from '@/lib/analytics/server';
import {
  resolveOrCreateAccount,
  runNewAccountEffects,
  type ResolvedAccount,
} from '@/lib/auth/create-account';
import { establishSession, type EstablishedSession } from '@/lib/auth/establish-session';
import {
  CONTACT_INTENT_COOKIE,
  readContactIntent,
  type ContactIntent,
} from '@/lib/proposal-contact/contact-intent';
import { applyContactIntent } from '@/lib/proposal-contact/complete-contact-sign-in';
import type { ProposalContactSignInMethod } from '@balo/analytics/events';

export const dynamic = 'force-dynamic';

function determineRedirectUrl(resolved: ResolvedAccount, req: NextRequest): string {
  // An account created already owning its company is onboarded from the start.
  const needsOnboarding =
    resolved.claimed === null &&
    (resolved.isNewUser || resolved.user.onboardingCompleted === false);
  const returnTo = req.cookies.get('auth_return_to')?.value;
  const validReturnTo = returnTo && isValidReturnTo(returnTo) ? returnTo : null;

  // The return path survives onboarding only for the pending expert application and a contact's
  // proposal path; `onboardingUrlFor` drops anything else.
  if (needsOnboarding) return onboardingUrlFor(validReturnTo);
  if (validReturnTo) return validReturnTo;

  return resolved.user.activeMode === 'expert' ? '/expert/dashboard' : '/dashboard';
}

/**
 * The contact sign-in method a WorkOS `authenticationMethod` reports. Only the two OAuth providers
 * a contact can start from their proposal link map; any other method is not tracked as a contact
 * sign-in rather than recorded under a provider it did not use.
 */
function contactSignInMethod(
  authenticationMethod: string | undefined
): ProposalContactSignInMethod | undefined {
  switch (authenticationMethod) {
    case 'GoogleOAuth':
      return 'google';
    case 'MicrosoftOAuth':
      return 'microsoft';
    default:
      return undefined;
  }
}

/** Redirect to the login page with `error`, dropping any contact intent so it cannot linger. */
function redirectToLoginError(req: NextRequest, error: string): NextResponse {
  const response = NextResponse.redirect(new URL(`/login?error=${error}`, req.url));
  response.cookies.delete(CONTACT_INTENT_COOKIE);
  return response;
}

/**
 * Where the sign-in lands. A contact who chose an action on their proposal link has a sealed
 * intent: applying it claims their company and returns the chosen action's path. Anyone else
 * follows the stored return path or their dashboard.
 */
async function resolveRedirectUrl(
  resolved: ResolvedAccount,
  established: EstablishedSession,
  req: NextRequest,
  intent: ContactIntent | undefined,
  authenticationMethod: string | undefined
): Promise<string> {
  if (intent === undefined) return determineRedirectUrl(resolved, req);

  return applyContactIntent({
    user: {
      id: resolved.user.id,
      email: resolved.user.email,
      timezone: resolved.user.timezone,
      onboardingCompleted: resolved.user.onboardingCompleted,
    },
    sessionUser: established.sessionUser,
    session: established.session,
    intent,
    method: contactSignInMethod(authenticationMethod),
    firstTime: resolved.isNewUser,
  });
}

export async function GET(req: NextRequest): Promise<NextResponse> {
  const code = req.nextUrl.searchParams.get('code');

  if (!code) {
    return redirectToLoginError(req, 'no_code');
  }

  try {
    const {
      user: workosUser,
      accessToken,
      refreshToken,
      authenticationMethod,
    } = await getWorkOS().userManagement.authenticateWithCode({ code, clientId });

    const intent = await readContactIntent(req);
    const resolved = await resolveOrCreateAccount(workosUser, {
      timezone: intent?.timezone,
      preferredCompanyId: intent?.companyId,
    });
    const established = await establishSession(
      resolved,
      accessToken,
      refreshToken,
      authenticationMethod
    );

    // BAL-360: a returning user whose workosId was re-linked onto their live
    // verified-email row (post-commit — the re-link tx already committed).
    if (resolved.didRelink) {
      trackServerAndFlush(AUTH_SERVER_EVENTS.AUTH_RELINK, {
        distinct_id: resolved.user.id,
        method: 'oauth',
      });
    }

    if (resolved.isNewUser) {
      await runNewAccountEffects(resolved, workosUser.emailVerified === true);
    }

    // Stamp `last_active_at` for every sign-in method, so "has signed in to the new Balo" can
    // turn true for an OAuth-only expert. Fire-and-forget: never delays the redirect.
    usersRepository.touch(resolved.user.id).catch((error: unknown) => {
      log.warn('Failed to update last active timestamp', {
        userId: resolved.user.id,
        error: error instanceof Error ? error.message : String(error),
      });
    });

    log.info('OAuth callback succeeded', {
      userId: resolved.user.id,
      isNewUser: resolved.isNewUser,
      provider: workosUser.id, // WorkOS user ID identifies the provider flow
    });

    const redirectUrl = await resolveRedirectUrl(
      resolved,
      established,
      req,
      intent,
      authenticationMethod
    );
    const response = NextResponse.redirect(new URL(redirectUrl, req.url));
    response.cookies.delete('auth_return_to');
    response.cookies.delete(CONTACT_INTENT_COOKIE);

    return response;
  } catch (error) {
    // BAL-360: a live user owns this email under a different identity and the
    // incoming profile is unverified — surface a clean conflict (never a 500).
    if (error instanceof AccountExistsError) {
      trackServerAndFlush(AUTH_SERVER_EVENTS.AUTH_CONFLICT, {
        distinct_id: error.existingUserId,
        method: 'oauth',
      });
      log.warn('OAuth callback: email owned by a different identity — conflict', {
        existingUserId: error.existingUserId,
      });
      return redirectToLoginError(req, 'account_exists');
    }
    log.error('OAuth callback failed', {
      error: error instanceof Error ? error.message : String(error),
      stack: error instanceof Error ? error.stack : undefined,
      path: req.nextUrl.pathname,
      hasCode: !!code,
    });
    return redirectToLoginError(req, 'auth_failed');
  }
}
