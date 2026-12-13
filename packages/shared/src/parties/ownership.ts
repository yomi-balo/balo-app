/**
 * parties/ownership — what an owner or admin of a party manages, as one phrase per party kind.
 * Pure data with no I/O, so the staff ownership confirmation (web) and the ownership emails (api)
 * read the same words and cannot drift on what the previous owner keeps managing.
 */

/**
 * The scope an admin manages, per party kind, written to follow "manages …" / "manage …".
 * The agency phrase names payout details because `manage_billing` covers them (BAL-688).
 */
export const PARTY_ADMIN_SCOPE: Readonly<Record<'company' | 'agency', string>> = {
  company: 'the team, billing and how people join',
  agency: 'the team, the agency’s engagements and its payout details',
};
