/**
 * Agency departure (ADR-1062) — the one definition of "this departure retires the login".
 *
 * A login whose email is on one of the agency's live domains belongs to the agency, so ending
 * that membership retires it. Any other login is the person's own and survives. The repository
 * applies this inside the transaction that ends the membership, and the Team tab applies it to
 * the confirm copy, so the two can never disagree.
 *
 * Pure: primitives only, no `@balo/db` import, client-safe.
 */
import { extractEmailDomain, normalizeDomain } from '../domains';

/**
 * True when `email`'s domain equals one of `liveDomains` after normalisation (trimmed,
 * lower-cased, leading `@` and trailing dots removed). Exact match only: a subdomain of a live
 * domain does not count. An email with no usable domain never retires.
 */
export function departureRetiresLogin(email: string, liveDomains: readonly string[]): boolean {
  const domain = extractEmailDomain(email);
  if (domain === null) return false;
  return liveDomains.some((liveDomain) => normalizeDomain(liveDomain) === domain);
}
