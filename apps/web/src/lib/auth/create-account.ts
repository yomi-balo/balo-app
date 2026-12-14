import 'server-only';

import { after } from 'next/server';
import { usersRepository, type User } from '@balo/db';
import { canonicalTimezone } from '@balo/shared/timezone';
import { resolveLinkedUser } from '@/lib/auth/resolve-identity';
import { USER_TERMS_VERSION } from '@/lib/legal/user-terms';
import { log, errorMessage } from '@/lib/logging';
import { publishNotificationEvent } from '@/lib/notifications/publish';
import { runDomainJoinAndEmit } from '@/lib/domain-join/run-domain-join';
import { runGuestConversionAndEmit } from '@/lib/guest-conversion/run-guest-conversion';
import { runInviteAcceptedEffects } from '@/lib/party-invites/accept-company-invite';
import {
  findClaimableContactInvite,
  type ClaimableInvite,
} from '@/lib/party-invites/claimable-contact-invite';

/** The WorkOS identity a new Balo account is created from. */
export interface AccountIdentity {
  workosId: string;
  email: string;
  firstName: string | null;
  lastName: string | null;
  avatarUrl: string | null;
  emailVerified: boolean;
}

/** What the sign-in path knows when it creates an account. */
export interface AccountCreationOptions {
  timezone?: string | null;
  /**
   * The company whose proposal link the contact came from: only its owner invite is claimed. Absent
   * for a plain sign-up, which claims the newest waiting owner invite.
   */
  preferredCompanyId?: string;
}

export interface CreatedAccount {
  user: User;
  companyId: string;
  companyName: string;
  companyRole: 'owner' | 'admin' | 'member';
  /** The owner invite this account claimed at creation, or null for an ordinary sign-up. */
  claimed: ClaimableInvite | null;
}

async function claimOwnerInvite(
  identity: AccountIdentity,
  claimable: ClaimableInvite,
  timezone: string | null,
  now: Date
): Promise<CreatedAccount | null> {
  const result = await usersRepository.createWithClaimedOwnerInvite(
    {
      workosId: identity.workosId,
      email: identity.email,
      firstName: identity.firstName,
      lastName: identity.lastName,
      avatarUrl: identity.avatarUrl,
      emailVerified: true,
      activeMode: 'client',
      timezone,
      acceptedUserTermsVersion: USER_TERMS_VERSION,
    },
    claimable.invite.id,
    now
  );
  if (result.outcome !== 'claimed') {
    log.warn('Owner invite could not be claimed at account creation; creating a workspace', {
      inviteId: claimable.invite.id,
    });
    return null;
  }

  await runInviteAcceptedEffects({
    invite: claimable.invite,
    companyName: claimable.companyName,
    joinMode: claimable.joinMode,
    userId: result.user.id,
    auditEventId: result.auditEventId,
    hadPendingRequest: false,
    path: 'account_creation',
    now,
  });

  return {
    user: result.user,
    companyId: result.companyId,
    companyName: claimable.companyName,
    companyRole: result.membership.role,
    claimed: claimable,
  };
}

/**
 * Create the Balo account for a WorkOS identity that has none. When the address is verified and
 * matches a live, sent owner invite, the account is created already owning that company, with no
 * personal workspace and onboarding complete. Otherwise (no invite, an unverified address, or an
 * invite that stopped being claimable) it gets the usual personal workspace and onboarding.
 */
export async function createAccountForIdentity(
  identity: AccountIdentity,
  opts: AccountCreationOptions = {}
): Promise<CreatedAccount> {
  const now = new Date();

  if (identity.emailVerified) {
    const claimable = await findClaimableContactInvite(identity.email, now, {
      companyId: opts.preferredCompanyId,
    });
    if (claimable !== null) {
      const timezone = opts.timezone ? canonicalTimezone(opts.timezone) : null;
      const claimed = await claimOwnerInvite(identity, claimable, timezone, now);
      if (claimed !== null) return claimed;
    }
  }

  const created = await usersRepository.createWithWorkspace({
    workosId: identity.workosId,
    email: identity.email,
    firstName: identity.firstName,
    lastName: identity.lastName,
    avatarUrl: identity.avatarUrl,
    emailVerified: identity.emailVerified,
    activeMode: 'client',
    acceptedUserTermsVersion: USER_TERMS_VERSION,
  });
  return {
    user: created.user,
    companyId: created.company.id,
    companyName: created.company.name,
    companyRole: created.membership.role,
    claimed: null,
  };
}

/** The WorkOS user an authentication returned. */
export interface WorkosUserLike {
  id: string;
  email: string;
  firstName: string | null;
  lastName: string | null;
  profilePictureUrl: string | null;
  emailVerified: boolean;
}

export interface ResolvedAccount extends CreatedAccount {
  isNewUser: boolean;
  /** True when a workosId miss re-linked onto a live verified-email user. */
  didRelink: boolean;
}

/**
 * Resolve a WorkOS user to the live Balo account it names, or null when none is linked. Never
 * creates one. Throws `AccountExistsError` when a live email is owned under a different identity
 * and either side is unverified. A returning user's profile is synced from the provider on every
 * sign-in: the OAuth avatar unless they uploaded their own (an R2 key, which does not start with
 * `http`), and the verified flag.
 */
export async function resolveExistingAccount(
  workosUser: WorkosUserLike
): Promise<ResolvedAccount | null> {
  const resolved = await resolveLinkedUser(workosUser);
  if (resolved === null) return null;

  const existing = resolved.user;
  const shouldUpdateAvatar = !existing.avatarUrl || existing.avatarUrl.startsWith('http');
  const updatedUser = await usersRepository.update(existing.id, {
    avatarUrl: shouldUpdateAvatar
      ? (workosUser.profilePictureUrl ?? existing.avatarUrl)
      : existing.avatarUrl,
    emailVerified: workosUser.emailVerified || existing.emailVerified,
  });

  const userWithCompany = await usersRepository.findWithCompany(updatedUser.id);
  const membership = userWithCompany?.companyMemberships?.[0];
  if (membership === undefined) {
    throw new Error('User has no company membership');
  }

  return {
    user: updatedUser,
    companyId: membership.company.id,
    companyName: membership.company.name,
    companyRole: membership.role,
    claimed: null,
    isNewUser: false,
    didRelink: resolved.didRelink,
  };
}

/**
 * Resolve a WorkOS user to a live Balo account, creating one when there is none (see
 * {@link resolveExistingAccount} for the existing-account rules).
 */
export async function resolveOrCreateAccount(
  workosUser: WorkosUserLike,
  opts: AccountCreationOptions = {}
): Promise<ResolvedAccount> {
  const existing = await resolveExistingAccount(workosUser);
  if (existing !== null) return existing;

  const created = await createAccountForIdentity(
    {
      workosId: workosUser.id,
      email: workosUser.email,
      firstName: workosUser.firstName,
      lastName: workosUser.lastName,
      avatarUrl: workosUser.profilePictureUrl ?? null,
      emailVerified: workosUser.emailVerified ?? false,
    },
    opts
  );
  return { ...created, isNewUser: true, didRelink: false };
}

/**
 * The post-commit work for an account just created: the welcome email, the domain join (skipped
 * for an account that claimed its company), and guest-conversion linkage. `emailVerified` is the
 * provider's own flag for the address, which both helpers gate on. Guest conversion runs
 * with `after()`, strictly after the response, so it can neither fail nor delay sign-in. The
 * helpers log their own failures; the catches here are a backstop.
 */
export async function runNewAccountEffects(
  account: ResolvedAccount,
  emailVerified: boolean
): Promise<void> {
  // Experts sign up as clients first, then apply separately.
  publishNotificationEvent('user.welcome', {
    correlationId: account.user.id,
    userId: account.user.id,
    role: 'client',
  }).catch(() => {
    // publishNotificationEvent already logs internally
  });

  // The helpers' verified hard-gates stand down when the provider did not verify the address.
  const identity = {
    userId: account.user.id,
    email: account.user.email,
    emailVerified,
  };
  if (account.claimed === null) {
    await runDomainJoinAndEmit(identity).catch(() => {
      // runDomainJoinAndEmit already logs internally.
    });
  }
  after(() =>
    runGuestConversionAndEmit(identity).catch((error: unknown) => {
      log.warn('Guest conversion rejected after sign-in (auth unaffected)', {
        userId: identity.userId,
        error: errorMessage(error),
      });
    })
  );
}
