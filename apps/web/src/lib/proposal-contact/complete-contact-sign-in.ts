import 'server-only';

import { usersRepository } from '@balo/db';
import { companyWorkspaceKey } from '@balo/shared/workspaces';
import { canonicalTimezone } from '@balo/shared/timezone';
import type { ProposalContactSignInMethod } from '@balo/analytics/events';
import { AccountExistsError } from '@/lib/auth/errors';
import { getSession, type SessionUser } from '@/lib/auth/session';
import {
  resolveOrCreateAccount,
  runNewAccountEffects,
  type WorkosUserLike,
} from '@/lib/auth/create-account';
import { establishSession } from '@/lib/auth/establish-session';
import {
  trackServerAndFlush,
  AUTH_SERVER_EVENTS,
  PROPOSAL_SHARING_SERVER_EVENTS,
} from '@/lib/analytics/server';
import { log } from '@/lib/logging';
import { acceptCompanyInvite } from '@/lib/party-invites/accept-company-invite';
import { findClaimableContactInvite } from '@/lib/party-invites/claimable-contact-invite';
import { switchWorkspace } from '@/lib/workspaces/switch-workspace';
import type { ContactIntent } from './contact-intent';
import { onboardingUrlFor } from '@/lib/auth/onboarding-return-to';
import { contactLandingPath, contactStandingPath } from './return-to';
import { refuseOutsider, resolveProposalViewerStanding } from './viewer-standing';

type Session = Awaited<ReturnType<typeof getSession>>;

export interface ApplyContactIntentInput {
  /** The signed-in Balo account, read from the database. */
  user: { id: string; email: string; timezone: string | null; onboardingCompleted: boolean };
  sessionUser: SessionUser;
  session: Session;
  intent: ContactIntent;
  /** How the contact signed in; absent when they already had a session, which emits no sign-in. */
  method?: ProposalContactSignInMethod;
  firstTime: boolean;
}

/**
 * Claim the company's owner invite for the signed-in contact and make that company their active
 * workspace. Only called for the address the link is bound to. Resolves to whether the claim
 * joined the company. A refusal or a failure is logged, never thrown: the contact still lands on
 * their chosen page.
 */
async function claimBoundInvite(input: ApplyContactIntentInput): Promise<boolean> {
  const { user, sessionUser, session, intent } = input;

  try {
    const claimable = await findClaimableContactInvite(user.email, new Date(), {
      companyId: intent.companyId,
    });
    if (claimable === null) return false;

    const result = await acceptCompanyInvite({ id: user.id }, claimable.invite.id, 'accept_screen');
    if (!result.ok) {
      log.warn('Contact invite claim refused', { linkId: intent.linkId, userId: user.id });
      return false;
    }
    if (!result.joined) return false;

    await switchWorkspace(
      sessionUser,
      companyWorkspaceKey(result.companyId),
      'invite_accepted',
      session
    );
    return true;
  } catch (error) {
    log.error('Contact invite claim failed', {
      linkId: intent.linkId,
      userId: user.id,
      error: error instanceof Error ? error.message : String(error),
      stack: error instanceof Error ? error.stack : undefined,
    });
    return false;
  }
}

/** Store the browser's time zone for an account that has none. */
async function fillMissingTimezone(
  user: { id: string; timezone: string | null },
  timezone: string | null
): Promise<void> {
  if (user.timezone !== null || timezone === null) return;
  const canonical = canonicalTimezone(timezone);
  if (canonical === null) return;
  try {
    await usersRepository.update(user.id, { timezone: canonical });
  } catch (error) {
    log.warn('Contact sign-in could not store the time zone', {
      userId: user.id,
      error: error instanceof Error ? error.message : String(error),
    });
  }
}

/** The landing, carried through onboarding for an account that has not finished it. */
function throughOnboarding(landing: string, onboardingCompleted: boolean): string {
  return onboardingCompleted ? landing : onboardingUrlFor(landing);
}

/**
 * Where a signed-in visitor who is not the bound address goes. A member of the company lands on
 * the action in that company's workspace; someone who still has to onboard is sent through it and
 * back to the standing screen (the in-app landing is not theirs yet); anyone else gets the standing screen on the shared page,
 * and an outsider is counted on the way. An intent sealed before the token was carried falls back
 * to the landing; a failed read goes to the standing page, which re-resolves for itself.
 */
async function routeNonContact(input: ApplyContactIntentInput, landing: string): Promise<string> {
  const { user, intent, sessionUser, session } = input;
  const { token } = intent;
  if (token === undefined) return throughOnboarding(landing, user.onboardingCompleted);

  const standingPath = contactStandingPath(token, intent.action);
  try {
    const standing = await resolveProposalViewerStanding(user, {
      recipientEmail: intent.recipientEmail,
      companyId: intent.companyId,
    });
    switch (standing.kind) {
      case 'member':
        await switchWorkspace(
          sessionUser,
          companyWorkspaceKey(intent.companyId),
          'deep_link_auto',
          session
        );
        return throughOnboarding(landing, user.onboardingCompleted);
      case 'needs_onboarding':
        return onboardingUrlFor(standingPath);
      case 'outsider':
        refuseOutsider(standing, intent.action, user.id);
        return standingPath;
      default:
        return standingPath;
    }
  } catch (error) {
    log.error('Contact sign-in could not classify the visitor', {
      linkId: intent.linkId,
      userId: user.id,
      error: error instanceof Error ? error.message : String(error),
      stack: error instanceof Error ? error.stack : undefined,
    });
    return standingPath;
  }
}

/**
 * Finish a sign-in from a proposal link once the session exists. The bound address claims the
 * owner invite; every address has a missing time zone filled in and the sign-in recorded. Returns
 * where to send them: for the bound address, the in-app path with the chosen action open (or the
 * onboarding URL that carries it); for anyone else, the route their standing calls for.
 */
export async function applyContactIntent(input: ApplyContactIntentInput): Promise<string> {
  const { user, intent, method, firstTime } = input;
  const isContact = user.email.toLowerCase() === intent.recipientEmail.toLowerCase();
  const claimed = isContact ? await claimBoundInvite(input) : false;
  await fillMissingTimezone(user, intent.timezone);

  if (method !== undefined) {
    trackServerAndFlush(PROPOSAL_SHARING_SERVER_EVENTS.CONTACT_SIGNED_IN, {
      method,
      action: intent.action,
      first_time: firstTime,
      distinct_id: user.id,
    });
    log.info('Contact signed in', {
      linkId: intent.linkId,
      method,
      action: intent.action,
      firstTime,
      claimed,
    });
  }

  const landing = contactLandingPath(intent.action, intent.requestId, intent.relationshipId);
  if (isContact) return throughOnboarding(landing, user.onboardingCompleted);
  return routeNonContact(input, landing);
}

export type CompleteContactSignInResult =
  | { ok: true; redirectTo: string }
  | { ok: false; reason: 'account_exists' };

/**
 * The emailed-code sign-in's tail, called once WorkOS has verified the code: resolve or create the
 * Balo account (claiming the owner invite for a new one), seal the session, run the new-account
 * effects, then apply the intent. An address already owned under another identity refuses cleanly.
 */
export async function completeContactSignIn(input: {
  workosUser: WorkosUserLike;
  accessToken: string;
  refreshToken: string;
  method: ProposalContactSignInMethod;
  intent: ContactIntent;
}): Promise<CompleteContactSignInResult> {
  const { workosUser, accessToken, refreshToken, method, intent } = input;
  try {
    const account = await resolveOrCreateAccount(workosUser, {
      timezone: intent.timezone,
      preferredCompanyId: intent.companyId,
    });
    const { session, sessionUser } = await establishSession(account, accessToken, refreshToken);
    if (account.didRelink) {
      trackServerAndFlush(AUTH_SERVER_EVENTS.AUTH_RELINK, {
        distinct_id: account.user.id,
        method: 'otp',
      });
    }
    if (account.isNewUser) await runNewAccountEffects(account, workosUser.emailVerified === true);

    const redirectTo = await applyContactIntent({
      user: {
        id: account.user.id,
        email: account.user.email,
        timezone: account.user.timezone,
        onboardingCompleted: account.user.onboardingCompleted,
      },
      sessionUser,
      session,
      intent,
      method,
      firstTime: account.isNewUser,
    });
    return { ok: true, redirectTo };
  } catch (error) {
    if (error instanceof AccountExistsError) {
      trackServerAndFlush(AUTH_SERVER_EVENTS.AUTH_CONFLICT, {
        distinct_id: error.existingUserId,
        method: 'otp',
      });
      log.warn('Contact sign-in: email owned by a different identity — conflict', {
        existingUserId: error.existingUserId,
      });
      return { ok: false, reason: 'account_exists' };
    }
    throw error;
  }
}
