'use server';

import 'server-only';

import { z } from 'zod';
import { usersRepository } from '@balo/db';
import { companyWorkspaceKey } from '@balo/shared/workspaces';
import { getSession } from '@/lib/auth/session';
import { accountRefusalFor } from '@/lib/auth/account-liveness';
import { type AuthResult } from '@/lib/auth/errors';
import { log } from '@/lib/logging';
import { acceptCompanyInvite } from '@/lib/party-invites/accept-company-invite';
import { switchWorkspace } from '@/lib/workspaces/switch-workspace';

interface JoinInvitedCompanyResult {
  redirectTo: string;
  companyName: string;
}

const inviteIdSchema = z.uuid();

const SESSION_ENDED_ERROR = 'Your session ended. Sign in again to join.';
const ALREADY_ONBOARDED_ERROR =
  "You've already finished setting up. Open the invite link from your email to join.";
const INVALID_INVITE_ERROR = "That invite link isn't valid. Open it again from your email.";

/**
 * BAL-689 invited-join terminal of onboarding. A new sign-up whose verified address has a waiting
 * invite joins that company and completes onboarding in client mode, in one step.
 *
 * Takes only the invite id, and the shared accept core re-checks it against the signed-in
 * account's own stored address, so the id grants nothing to anyone else. Uses `getSession()`
 * directly (mid-onboarding), never throws to the client, and fails CLOSED: any refusal returns a
 * typed error with no navigation and onboarding stays open.
 *
 * The workspace switch receives this action's own session object, so the cookie is saved once
 * with the onboarding flags and the new workspace together.
 */
export async function joinInvitedCompanyAction(
  inviteId: string
): Promise<AuthResult<JoinInvitedCompanyResult>> {
  const session = await getSession();
  if (!session?.user?.id) {
    return { success: false, error: SESSION_ENDED_ERROR };
  }
  // ACCOUNT LIVENESS against the LIVE row — one of the bounded `getSession()`-only set (see
  // `complete-onboarding.ts`); `accountRefusalFor`, not `assertAccountLive`, because this action
  // returns a typed result.
  if ((await accountRefusalFor(session.user.id, { path: 'action', emit: true })) !== null) {
    return { success: false, error: SESSION_ENDED_ERROR };
  }
  if (session.user.onboardingCompleted) {
    return { success: false, error: ALREADY_ONBOARDED_ERROR };
  }
  const parsed = inviteIdSchema.safeParse(inviteId);
  if (!parsed.success) {
    return { success: false, error: INVALID_INVITE_ERROR };
  }

  try {
    const accepted = await acceptCompanyInvite(session.user, parsed.data, 'onboarding');
    if (!accepted.ok) {
      return { success: false, error: accepted.error };
    }

    await usersRepository.update(session.user.id, {
      activeMode: 'client',
      onboardingCompleted: true,
    });
    session.user.activeMode = 'client';
    session.user.onboardingCompleted = true;

    const switched = await switchWorkspace(
      session.user,
      companyWorkspaceKey(accepted.companyId),
      'invite_accepted',
      session
    );
    if (!switched.ok) {
      log.warn('Workspace switch after invited join was refused', {
        userId: session.user.id,
        companyId: accepted.companyId,
        reason: switched.reason,
      });
    }
    // A switch that changed the workspace already saved this session; any other outcome did not,
    // and the onboarding flags above still have to reach the cookie.
    if (!switched.ok || !switched.changed) {
      await session.save();
    }

    return {
      success: true,
      data: { redirectTo: '/dashboard', companyName: accepted.companyName },
    };
  } catch (error) {
    log.error('Failed to join invited company', {
      userId: session.user.id,
      error: error instanceof Error ? error.message : String(error),
      stack: error instanceof Error ? error.stack : undefined,
    });
    return {
      success: false,
      error: "We couldn't add you to that team just now. Please try again.",
    };
  }
}
