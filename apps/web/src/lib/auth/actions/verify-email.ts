'use server';

import 'server-only';

import { after } from 'next/server';
import { getWorkOS, clientId } from '@/lib/auth/config';
import { getSession } from '@/lib/auth/session';
import { usersRepository, type User } from '@balo/db';
import { type AuthResult, mapWorkOSError, AccountExistsError } from '@/lib/auth/errors';
import { resolveLinkedUser, ACCOUNT_EXISTS_MESSAGE } from '@/lib/auth/resolve-identity';
import { verifyEmailSchema, type VerifyEmailFormData } from '@/components/balo/auth/schemas';
import { log, errorMessage } from '@/lib/logging';
import { USER_TERMS_VERSION } from '@/lib/legal/user-terms';
import { publishNotificationEvent } from '@/lib/notifications/publish';
import { trackServerAndFlush, AUTH_SERVER_EVENTS } from '@/lib/analytics/server';
import { runDomainJoinAndEmit } from '@/lib/domain-join/run-domain-join';
import { runGuestConversionAndEmit } from '@/lib/guest-conversion/run-guest-conversion';

export type VerifyEmailInput = VerifyEmailFormData;

interface VerifyEmailResult {
  needsOnboarding: boolean;
  userId: string;
  email: string;
  activeMode: 'client' | 'expert';
  platformRole: 'user' | 'admin' | 'super_admin';
}

export async function verifyEmailAction(
  input: VerifyEmailInput
): Promise<AuthResult<VerifyEmailResult>> {
  // 1. Validate
  const parsed = verifyEmailSchema.safeParse(input);
  if (!parsed.success) {
    return { success: false, error: parsed.error.issues[0]?.message ?? 'Invalid input.' };
  }
  const { pendingAuthToken, code } = parsed.data;

  try {
    // 2. Complete email verification with WorkOS.
    //    Exchanges the pending token + OTP code for real auth tokens.
    const authResponse = await getWorkOS().userManagement.authenticateWithEmailVerification({
      clientId,
      pendingAuthenticationToken: pendingAuthToken,
      code,
    });

    const workosUser = authResponse.user;

    // 3. Resolve the WorkOS identity to a LIVE Balo user (handles double-submit /
    //    retry races AND a workosId churn re-link). BAL-362: build the identity with
    //    emailVerified: true — OTP definitionally PROVES verification, matching the
    //    create path's hardcoded flag. The only reachable conflict is therefore an
    //    existing-row-unverified match → clean account_exists (handled in the catch).
    const resolved = await resolveLinkedUser({
      id: workosUser.id,
      email: workosUser.email,
      emailVerified: true,
    });
    let existingUser: User;
    let isNewUser = false;
    let didRelink = false;

    if (resolved) {
      existingUser = resolved.user;
      didRelink = resolved.didRelink;
    } else {
      // Create Balo user + personal workspace in a single transaction.
      // Name is null -- will be collected in onboarding for email sign-ups.
      const created = await usersRepository.createWithWorkspace({
        workosId: workosUser.id,
        email: workosUser.email,
        firstName: workosUser.firstName ?? null,
        lastName: workosUser.lastName ?? null,
        emailVerified: true,
        activeMode: 'client',
        acceptedUserTermsVersion: USER_TERMS_VERSION,
      });
      existingUser = created.user;
      isNewUser = true;
    }

    // 4. Load company membership (always exists — created at signup or recovery above)
    const userWithCompany = await usersRepository.findWithCompany(existingUser.id);
    if (!userWithCompany?.companyMemberships?.[0]) {
      return { success: false, error: 'Account setup incomplete. Please try signing in.' };
    }

    const user = existingUser;
    const membership = userWithCompany.companyMemberships[0];

    // 5. Set session cookie
    const session = await getSession();
    session.user = {
      id: user.id,
      email: user.email,
      firstName: user.firstName,
      lastName: user.lastName,
      avatarUrl: user.avatarUrl ?? null,
      activeMode: user.activeMode,
      onboardingCompleted: false,
      platformRole: 'user',
      // BAL-560 — NO `platformCapabilities`. A row minted here is `platform_role: 'user'`, and
      // the `users_platform_capabilities_staff_array` CHECK forbids a non-staff row from
      // carrying an override at all (D1). There is nothing to seal, and the resolver would
      // ignore it if there were.
      // BAL-350: OTP verification is definitionally an email signup — hardcode
      // 'email' rather than trusting WorkOS (which may report MagicAuth/Password).
      authMethod: 'email',
      companyId: membership.company.id,
      companyName: membership.company.name,
      companyRole: membership.role,
    };
    session.accessToken = authResponse.accessToken;
    session.refreshToken = authResponse.refreshToken;
    await session.save();

    // BAL-362: a returning user whose workosId was re-linked onto their live
    // verified-email row (post-commit — the re-link tx already committed). Mutually
    // exclusive with isNewUser below, so the welcome email / domain-join are skipped.
    if (didRelink) {
      trackServerAndFlush(AUTH_SERVER_EVENTS.AUTH_RELINK, {
        distinct_id: user.id,
        method: 'otp',
      });
    }

    if (isNewUser) {
      // role is always 'client' — experts sign up as clients first,
      // then apply separately (see expert.application_submitted event).
      // The 'expert' variant of WelcomeEmail is reserved for a future
      // expert-specific signup flow.
      publishNotificationEvent('user.welcome', {
        correlationId: user.id,
        userId: user.id,
        role: 'client',
      }).catch(() => {
        // publishNotificationEvent logs internally
      });

      // BAL-345 + BAL-489 — two post-commit new-user helpers. `true` is
      // legitimately hardcoded here — the OTP flow PROVES the email is verified.
      // Domain-join runs INLINE with its own belt-and-suspenders
      // `.catch` (it already logs internally). Guest-conversion is scheduled with
      // `after()` so it runs strictly AFTER the response — it can neither fail nor
      // delay signup — and its `.catch` covers a call that rejects inside that
      // scheduled callback (never surfaced through the helper's own logger).
      const newUserIdentity = { userId: user.id, email: user.email, emailVerified: true };
      await runDomainJoinAndEmit(newUserIdentity).catch(() => {
        // runDomainJoinAndEmit already logs internally.
      });
      after(() =>
        runGuestConversionAndEmit(newUserIdentity).catch((error: unknown) => {
          log.warn('Guest conversion rejected after email verification (auth unaffected)', {
            userId: newUserIdentity.userId,
            error: errorMessage(error),
          });
        })
      );
    }

    // BAL-362: also reached on the re-link / double-submit path (no user created),
    // so the message states only what always holds — verification completed.
    log.info('Email verification completed', {
      userId: user.id,
      email: user.email,
      isNewUser,
    });

    return {
      success: true,
      data: {
        needsOnboarding: true,
        userId: user.id,
        email: user.email,
        activeMode: user.activeMode,
        platformRole: 'user',
      },
    };
  } catch (error) {
    // BAL-362: a live Balo user owns this email under a different identity and its
    // existing row is unverified — refuse the re-link, surface a clean conflict (the
    // incoming OTP identity is always verified, so this is the only conflict here).
    // `distinct_id` is the internal user id only (never the email/PII).
    if (error instanceof AccountExistsError) {
      trackServerAndFlush(AUTH_SERVER_EVENTS.AUTH_CONFLICT, {
        distinct_id: error.existingUserId,
        method: 'otp',
      });
      log.warn('Email verification: email owned by a different identity — conflict', {
        existingUserId: error.existingUserId,
      });
      return { success: false, error: ACCOUNT_EXISTS_MESSAGE, code: 'account_exists' };
    }
    log.error('Email verification failed', {
      error: error instanceof Error ? error.message : String(error),
      stack: error instanceof Error ? error.stack : undefined,
    });
    return { success: false, error: mapWorkOSError(error) };
  }
}
