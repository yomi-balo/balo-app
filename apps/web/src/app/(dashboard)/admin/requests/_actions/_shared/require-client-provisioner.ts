import 'server-only';

import { getCurrentUser, type SessionUser } from '@/lib/auth/session';
import { canRaiseRequestForCompany } from '@/lib/authz/raise-request-for-company';

/**
 * One generic denial for every arm (signed out, impersonated, no capability, revoked) so a caller
 * cannot tell which one refused them.
 */
export const CLIENT_PROVISIONER_DENIED = 'You do not have permission to do this.';

/**
 * The auth preamble for every staff client-setup action. Each action calls it as its FIRST
 * statement: `canRaiseRequestForCompany(user, null)` is the session check, the live revocation
 * re-read and the impersonation refusal in one (a Server Action never runs `checkSessionDrift`).
 */
export async function requireClientProvisioner(): Promise<
  { ok: true; user: SessionUser } | { ok: false; error: string }
> {
  const user = await getCurrentUser();
  if (!user) return { ok: false, error: CLIENT_PROVISIONER_DENIED };
  if (!(await canRaiseRequestForCompany(user, null))) {
    return { ok: false, error: CLIENT_PROVISIONER_DENIED };
  }
  return { ok: true, user };
}
