/**
 * solo-agency — the agency-of-one a solo expert owns, and the names it is paid under.
 *
 * Every expert has an agency (ADR-1034). An independent expert owns an agency of one whose name
 * is an internal payout-entity label: the UI never shows it to them as "your agency". These
 * helpers are the one place that label, the "solo" test, and the Airwallex payee name are
 * decided.
 *
 * Pure: primitives only, no `@balo/db` import.
 */

/** The label a solo agency gets when its owner has no usable name. */
export const SOLO_AGENCY_FALLBACK_NAME = 'Independent Expert';

/**
 * The internal payout-entity name for a solo agency: `"${firstName} ${lastName}".trim()`, or
 * {@link SOLO_AGENCY_FALLBACK_NAME} when that is empty.
 */
export function soloAgencyName(firstName: string | null, lastName: string | null): string {
  const composed = `${firstName ?? ''} ${lastName ?? ''}`.trim();
  return composed || SOLO_AGENCY_FALLBACK_NAME;
}

/**
 * True when an agency is an agency of one: it has at most one live member. The one definition of
 * "solo" for the Payouts tab, the payout notice and analytics.
 */
export function isSoloAgency(liveMemberCount: number): boolean {
  return liveMemberCount <= 1;
}

/**
 * The payee name sent to Airwallex: the agency's name, unless it is the generic solo fallback, in
 * which case the acting person's name, and `'Expert'` when they have none either.
 */
export function airwallexPayeeName(
  agencyName: string,
  firstName: string | null,
  lastName: string | null
): string {
  if (agencyName !== SOLO_AGENCY_FALLBACK_NAME) return agencyName;
  return `${firstName ?? ''} ${lastName ?? ''}`.trim() || 'Expert';
}
