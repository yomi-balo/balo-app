import 'server-only';

import { z } from 'zod';

/** HTTP status of a WorkOS SDK error, when it carries one. */
export function statusOf(error: unknown): number | undefined {
  if (typeof error !== 'object' || error === null || !('status' in error)) return undefined;
  const { status } = error;
  return typeof status === 'number' ? status : undefined;
}

/** WorkOS's own error code (`code`, else `rawData.code`), when the SDK error carries one. */
export function workosCodeOf(error: unknown): string | undefined {
  if (typeof error !== 'object' || error === null) return undefined;
  const { code, rawData } = error as { code?: unknown; rawData?: { code?: unknown } };
  const value = code ?? rawData?.code;
  return typeof value === 'string' ? value : undefined;
}

/**
 * WorkOS 4xx codes about the account or its organization, not the code typed. Retrying the code
 * cannot help, so they read as a failed sign-in rather than "That code didn't work".
 */
const ACCOUNT_STATE_CODES: ReadonlySet<string> = new Set([
  'user_suspended',
  'sso_required',
  'mfa_enrollment',
  'mfa_challenge',
  'organization_selection_required',
  'organization_authentication_methods_required',
  'email_verification_required',
]);

/** The six-digit emailed code. Spaces typed or pasted into it are dropped before the check. */
export const signInCodeSchema = z
  .string()
  .max(16)
  .transform((value) => value.replaceAll(/\s/g, ''))
  .pipe(z.string().regex(/^\d{6}$/));

export type MagicAuthFailure = 'rate_limited' | 'invalid_code' | 'failed';

/** Map a failed Magic Auth code exchange to the refusal the person sees. */
export function magicAuthFailure(error: unknown): MagicAuthFailure {
  const status = statusOf(error);
  if (status === 429) return 'rate_limited';
  const code = workosCodeOf(error);
  if (code !== undefined && ACCOUNT_STATE_CODES.has(code)) return 'failed';
  if (status !== undefined && status >= 400 && status < 500) return 'invalid_code';
  return 'failed';
}
