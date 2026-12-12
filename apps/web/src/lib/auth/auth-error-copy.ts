/**
 * The ONE spelling of every auth failure the user is shown. `/login` renders these from its
 * `?error=` query parameter; the booking dialog's session-expiry panel re-authenticates in
 * place and hands {@link SESSION_EXPIRED_MESSAGE} straight to the modal.
 *
 * ⚠ EXTRACTED SO THERE IS NO SECOND SPELLING. A dialog that writes its own "your session has
 * expired" drifts from this one the moment either is reworded, and the two are shown in the
 * same flow.
 */

/** Shown when a live credential died and the user must re-authenticate to continue. */
export const SESSION_EXPIRED_MESSAGE = 'Your session has expired. Please sign in again.';

const ERROR_MESSAGES: Record<string, string> = {
  auth_failed: 'Authentication failed. Please try again.',
  missing_code: 'Authentication was incomplete. Please try again.',
  session_expired: SESSION_EXPIRED_MESSAGE,
  access_denied: 'Access was denied by the authentication provider.',
  account_suspended: 'Your account has been suspended. Please contact support.',
  account_deleted: 'Your account is no longer active. Please contact support.',
  // BAL-360: a live account already owns this email under a different identity and
  // the incoming profile was unverified — non-leaky copy (never reveal the method).
  account_exists:
    'An account with this email already exists. Please sign in with your original method.',
};

/**
 * A refusal the sign-in page explains with a notice rather than an error line. `account_inactive`
 * means an agency departure retired the login: nothing the person did wrong, so no red text.
 */
export type AuthNotice = 'retired_login';

const NOTICE_CODES: Record<string, AuthNotice> = {
  account_inactive: 'retired_login',
};

const VALID_ERROR_CODES = new Set(Object.keys(ERROR_MESSAGES));

/** The notice a `?error=` value is shown as, or `undefined` when it is an ordinary error. */
export function resolveAuthNotice(code: string | null): AuthNotice | undefined {
  if (code !== null && Object.hasOwn(NOTICE_CODES, code)) {
    return NOTICE_CODES[code];
  }
  return undefined;
}

/**
 * Resolve the user-facing auth error copy for a `?error=` query value. A known
 * code maps to its message; any other non-empty code falls back to the generic
 * failure copy; an absent code surfaces no error. A code shown as a notice
 * ({@link resolveAuthNotice}) surfaces no error line either.
 */
export function resolveErrorMessage(errorCode: string | null): string | undefined {
  if (resolveAuthNotice(errorCode) !== undefined) {
    return undefined;
  }
  if (errorCode && VALID_ERROR_CODES.has(errorCode)) {
    return ERROR_MESSAGES[errorCode];
  }
  if (errorCode) {
    return ERROR_MESSAGES.auth_failed;
  }
  return undefined;
}
