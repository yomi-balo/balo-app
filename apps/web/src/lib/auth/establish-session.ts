import 'server-only';

import { db, type User } from '@balo/db';
import { getSession, type SessionUser } from '@/lib/auth/session';
import { mapWorkosAuthMethod } from '@/lib/auth/auth-method';
import { sealedPlatformCapabilities } from '@/lib/auth/session-platform-capabilities';
import { deriveWorkspacesForUser } from '@/lib/workspaces/derive-workspaces';
import { applyWorkspaceDerivationToSessionUser } from '@/lib/workspaces/session-workspace';

type Session = Awaited<ReturnType<typeof getSession>>;

/** The session as sealed, with the user it carries (so a caller need not re-read the cookie). */
export interface EstablishedSession {
  session: Session;
  sessionUser: SessionUser;
}

/** A resolved Balo account plus the company its session opens in. */
export interface EstablishableUser {
  user: User;
  companyId: string;
  companyName: string;
  companyRole: 'owner' | 'admin' | 'member';
}

/**
 * Seal the Balo session for a freshly authenticated account: the user and company projection, the
 * expert profile when there is one, the stored workspace choice, and the WorkOS tokens. The OAuth
 * callback and the emailed-code sign-in both end here. Returns the session and the user it holds.
 */
export async function establishSession(
  resolved: EstablishableUser,
  accessToken: string,
  refreshToken: string,
  authenticationMethod?: string
): Promise<EstablishedSession> {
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
    // The per-user platform-capability override, sealed from the SAME row the role came from.
    // Absent whenever the column is NULL; `sealedPlatformCapabilities` is the one encoder, so no
    // seal point spells the field itself.
    ...sealedPlatformCapabilities(resolved.user),
    // Coarse auth method from the WorkOS response, for onboarding analytics. Undefined for
    // non-OAuth / unknown providers (never mislabelled).
    authMethod: mapWorkosAuthMethod(authenticationMethod),
    companyId: resolved.companyId,
    companyName: resolved.companyName,
    companyRole: resolved.companyRole,
    ...(expertProfile && {
      expertProfileId: expertProfile.id,
      verticalId: expertProfile.verticalId,
    }),
  };

  // Hydrate the workspace + projection on login, so a returning user lands in their STORED
  // `active_company_id`, not in `companyMemberships[0]`. `derived === null` (no company
  // membership at all) leaves `sessionUser` exactly as built above.
  const derived = await deriveWorkspacesForUser(resolved.user.id);
  if (derived !== null) {
    applyWorkspaceDerivationToSessionUser(sessionUser, derived);
  }

  session.user = sessionUser;
  session.accessToken = accessToken;
  session.refreshToken = refreshToken;
  await session.save();
  return { session, sessionUser };
}
