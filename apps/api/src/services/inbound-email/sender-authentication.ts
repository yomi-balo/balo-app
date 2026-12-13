/**
 * Whether the receiving mail server recorded a failed SPF or DMARC check for an inbound email.
 *
 * Brevo's inbound parsing forwards the message headers, and the receiving MTA stamps an
 * `Authentication-Results` header (RFC 8601): `mx.example; spf=pass smtp.mailfrom=a.com;
 * dmarc=fail (p=reject)`. The header name is matched case-insensitively, a header may arrive as
 * a string or an array of strings, and every instance is read: a `fail` in ANY of them counts.
 * A missing header changes nothing (a sender is not penalised for a header the server did not
 * write). `softfail`, `neutral` and `none` are not failures.
 *
 * The verdict is a signal about the From address, not proof of identity: a pass does not vouch
 * for the sender, it only fails to disqualify them.
 */

type HeaderValue = string | string[];

const HEADER_NAME = 'authentication-results';
const FAILED_CHECKS: ReadonlySet<string> = new Set(['spf=fail', 'dmarc=fail']);

function resultTokens(value: string): string[] {
  return value
    .toLowerCase()
    .split(';')
    .flatMap((clause) => clause.split(/\s/))
    .filter((token) => token !== '');
}

export function hasFailedSenderAuthentication(headers: Record<string, HeaderValue>): boolean {
  return Object.entries(headers)
    .filter(([name]) => name.toLowerCase() === HEADER_NAME)
    .flatMap(([, value]) => (Array.isArray(value) ? value : [value]))
    .some((value) => resultTokens(value).some((token) => FAILED_CHECKS.has(token)));
}
