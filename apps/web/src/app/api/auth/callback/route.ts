import { NextRequest, NextResponse, after } from 'next/server';
import { getWorkOS, clientId } from '@/lib/auth/config';
import { getSession, type SessionUser } from '@/lib/auth/session';
import { mapWorkosAuthMethod } from '@/lib/auth/auth-method';
import { db, usersRepository } from '@balo/db';
import { isValidReturnTo } from '@/lib/auth/validation';
import { PENDING_APPLY_PATH } from '@/lib/auth/onboarding-return-to';
import { AccountExistsError } from '@/lib/auth/errors';
import { resolveLinkedUser } from '@/lib/auth/resolve-identity';
import { log, errorMessage } from '@/lib/logging';
import { USER_TERMS_VERSION } from '@/lib/legal/user-terms';
import { publishNotificationEvent } from '@/lib/notifications/publish';
import { trackServerAndFlush, AUTH_SERVER_EVENTS } from '@/lib/analytics/server';
import { runDomainJoinAndEmit } from '@/lib/domain-join/run-domain-join';
import { runGuestConversionAndEmit } from '@/lib/guest-conversion/run-guest-conversion';
import { deriveWorkspacesForUser } from '@/lib/workspaces/derive-workspaces';
import { applyWorkspaceDerivationToSessionUser } from '@/lib/workspaces/session-workspace';
import { sealedPlatformCapabilities } from '@/lib/auth/session-platform-capabilities';

export const dynamic = 'force-dynamic';

interface ResolvedUser {
  user: Awaited<ReturnType<typeof usersRepository.findByWorkosId>> & { id: string };
  companyId: string;
  companyName: string;
  companyRole: 'owner' | 'admin' | 'member';
  isNewUser: boolean;
  // BAL-360: true when a workosId miss re-linked onto a live verified-email user.
  didRelink?: boolean;
}

async function resolveOrCreateUser(workosUser: {
  id: string;
  email: string;
  firstName: string | null;
  lastName: string | null;
  profilePictureUrl: string | null;
  emailVerified: boolean;
}): Promise<ResolvedUser> {
  // BAL-362: single shared resolver — a findByWorkosId hit, a safe re-link onto a
  // live verified-email row, or null (create). Throws AccountExistsError when a live
  // email is owned under a different identity and either side is unverified.
  const resolved = await resolveLinkedUser(workosUser);

  if (!resolved) {
    // No live workosId AND no live email → genuine new user (create path unchanged).
    const result = await usersRepository.createWithWorkspace({
      workosId: workosUser.id,
      email: workosUser.email,
      firstName: workosUser.firstName,
      lastName: workosUser.lastName,
      avatarUrl: workosUser.profilePictureUrl ?? null,
      emailVerified: workosUser.emailVerified ?? false,
      activeMode: 'client',
      acceptedUserTermsVersion: USER_TERMS_VERSION,
    });

    return {
      user: result.user,
      companyId: result.company.id,
      companyName: result.company.name,
      companyRole: result.membership.role,
      isNewUser: true,
    };
  }

  // Shared returning-user tail (covers findByWorkosId hits AND re-linked users).
  const existing = resolved.user;
  const didRelink = resolved.didRelink;

  // Sync profile data from OAuth provider on every login.
  // Only use OAuth avatar if user hasn't uploaded a custom one (R2 key).
  // R2 keys don't start with 'http', so preserve them.
  const shouldUpdateAvatar = !existing.avatarUrl || existing.avatarUrl.startsWith('http');
  const updatedUser = await usersRepository.update(existing.id, {
    avatarUrl: shouldUpdateAvatar
      ? (workosUser.profilePictureUrl ?? existing.avatarUrl)
      : existing.avatarUrl,
    emailVerified: workosUser.emailVerified || existing.emailVerified,
  });

  const userWithCompany = await usersRepository.findWithCompany(updatedUser.id);

  if (!userWithCompany?.companyMemberships?.[0]) {
    throw new Error('User has no company membership');
  }

  const membership = userWithCompany.companyMemberships[0];

  return {
    user: updatedUser,
    companyId: membership.company.id,
    companyName: membership.company.name,
    companyRole: membership.role,
    isNewUser: false,
    didRelink,
  };
}

async function createSession(
  resolved: ResolvedUser,
  accessToken: string,
  refreshToken: string,
  authenticationMethod?: string
): Promise<void> {
  const expertProfile = await db.query.expertProfiles.findFirst({
    where: (profiles, { eq }) => eq(profiles.userId, resolved.user.id),
  });

  const session = await getSession();
  const sessionUser: SessionUser = {
    id: resolved.user.id,
    email: resolved.user.email,
    firstName: resolved.user.firstName,
    lastName: resolved.user.lastName,
    avatarUrl: resolved.user.avatarUrl ?? null,
    activeMode: resolved.user.activeMode,
    onboardingCompleted: resolved.user.onboardingCompleted,
    platformRole: resolved.user.platformRole,
    // BAL-560 — the per-user platform-capability override, sealed from the SAME row the role
    // came from. Absent whenever the column is NULL (every row today); `sealedPlatformCapabilities`
    // is the one encoder, so no seal point spells the field itself.
    ...sealedPlatformCapabilities(resolved.user),
    // BAL-350: coarse auth method from the WorkOS OAuth response, for onboarding
    // analytics. Undefined for non-OAuth / unknown providers (never mislabelled).
    authMethod: mapWorkosAuthMethod(authenticationMethod),
    companyId: resolved.companyId,
    companyName: resolved.companyName,
    companyRole: resolved.companyRole,
    ...(expertProfile && {
      expertProfileId: expertProfile.id,
      verticalId: expertProfile.verticalId,
    }),
  };

  // BAL-494 / ADR-1053 — hydrate the workspace + projection on login. This is what makes AC
  // "persists across sessions/devices" true: a returning user lands in their STORED
  // `active_company_id`, not in `companyMemberships[0]`. `derived === null` (no company
  // membership at all) leaves `sessionUser` exactly as built above — the existing
  // `resolveOrCreateUser` guard (`throw new Error('User has no company membership')`) already
  // makes this unreachable for a returning user; keep the fallback anyway for defense in depth.
  const derived = await deriveWorkspacesForUser(resolved.user.id);
  if (derived !== null) {
    applyWorkspaceDerivationToSessionUser(sessionUser, derived);
  }

  session.user = sessionUser;
  session.accessToken = accessToken;
  session.refreshToken = refreshToken;
  await session.save();
}

function determineRedirectUrl(resolved: ResolvedUser, req: NextRequest): string {
  const needsOnboarding = resolved.isNewUser || resolved.user.onboardingCompleted === false;
  const returnTo = req.cookies.get('auth_return_to')?.value;
  const validReturnTo = returnTo && isValidReturnTo(returnTo) ? returnTo : null;

  if (needsOnboarding) {
    // HIGH 3 (BAL-502 FIX round) — the `auth_return_to` cookie used to be
    // dropped unread here, so a brand-new OAuth signup started from the
    // anonymous /expert/apply wizard (BAL-502 §22) never returned there once
    // onboarding completed. Thread it through as a query param instead —
    // restricted to that one origin specifically (not a generic returnTo): a
    // wider carry-through would change onboarding's terminal redirect for every
    // OAuth signup, not just this one, which is out of scope for this fix.
    if (validReturnTo === PENDING_APPLY_PATH) {
      return `/onboarding?returnTo=${encodeURIComponent(validReturnTo)}`;
    }
    return '/onboarding';
  }

  if (validReturnTo) {
    return validReturnTo;
  }

  return resolved.user.activeMode === 'expert' ? '/expert/dashboard' : '/dashboard';
}

export async function GET(req: NextRequest): Promise<NextResponse> {
  const code = req.nextUrl.searchParams.get('code');

  if (!code) {
    return NextResponse.redirect(new URL('/login?error=no_code', req.url));
  }

  try {
    const {
      user: workosUser,
      accessToken,
      refreshToken,
      authenticationMethod,
    } = await getWorkOS().userManagement.authenticateWithCode({ code, clientId });

    const resolved = await resolveOrCreateUser(workosUser);
    await createSession(resolved, accessToken, refreshToken, authenticationMethod);

    // BAL-360: a returning user whose workosId was re-linked onto their live
    // verified-email row (post-commit — the re-link tx already committed).
    if (resolved.didRelink) {
      trackServerAndFlush(AUTH_SERVER_EVENTS.AUTH_RELINK, {
        distinct_id: resolved.user.id,
        method: 'oauth',
      });
    }

    if (resolved.isNewUser) {
      // role is always 'client' — experts sign up as clients first,
      // then apply separately (see expert.application_submitted event).
      // The 'expert' variant of WelcomeEmail is reserved for a future
      // expert-specific signup flow.
      publishNotificationEvent('user.welcome', {
        correlationId: resolved.user.id,
        userId: resolved.user.id,
        role: 'client',
      }).catch(() => {
        // publishNotificationEvent already logs internally
      });

      // BAL-345 + BAL-489 — two post-commit new-user helpers. OAuth may
      // return an UNVERIFIED email — pass the real WorkOS flag, never assume true;
      // both helpers' verified hard-gates stand down when it is false. Domain-join
      // runs INLINE with its own belt-and-suspenders `.catch` (it
      // already logs internally). Guest-conversion is scheduled with `after()` so it
      // runs strictly AFTER the response — it can neither fail nor delay signup — and
      // its `.catch` covers a call that rejects inside that scheduled callback.
      const newUserIdentity = {
        userId: resolved.user.id,
        email: resolved.user.email,
        emailVerified: workosUser.emailVerified === true,
      };
      await runDomainJoinAndEmit(newUserIdentity).catch(() => {
        // runDomainJoinAndEmit already logs internally.
      });
      after(() =>
        runGuestConversionAndEmit(newUserIdentity).catch((error: unknown) => {
          log.warn('Guest conversion rejected after OAuth callback (auth unaffected)', {
            userId: newUserIdentity.userId,
            error: errorMessage(error),
          });
        })
      );
    }

    log.info('OAuth callback succeeded', {
      userId: resolved.user.id,
      isNewUser: resolved.isNewUser,
      provider: workosUser.id, // WorkOS user ID identifies the provider flow
    });

    const redirectUrl = determineRedirectUrl(resolved, req);
    const response = NextResponse.redirect(new URL(redirectUrl, req.url));
    response.cookies.delete('auth_return_to');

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
      return NextResponse.redirect(new URL('/login?error=account_exists', req.url));
    }
    log.error('OAuth callback failed', {
      error: error instanceof Error ? error.message : String(error),
      stack: error instanceof Error ? error.stack : undefined,
      path: req.nextUrl.pathname,
      hasCode: !!code,
    });
    return NextResponse.redirect(new URL('/login?error=auth_failed', req.url));
  }
}
