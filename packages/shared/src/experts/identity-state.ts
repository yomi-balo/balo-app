/**
 * experts/identity-state — where an expert profile stands in the staff "carry over" flow
 * (BAL-692). One definition, read by the Lookup row and the staff page so the two cannot
 * disagree about which profiles the tool applies to.
 *
 *  - `dormant`: the profile has no agency and carries a departure marker. Its owner left the
 *    agency and the login was retired, so nothing is live on it.
 *  - `unfinished`: the profile was carried to a live account (the marker is cleared) but the
 *    agency step has not run yet. It is approved, has no agency, and its owner is active.
 *
 * Anything else, including every profile that already has an agency, is `null`.
 */

export type ExpertIdentityState = 'dormant' | 'unfinished';

export interface ExpertIdentityStateInput {
  agencyId: string | null;
  agencyDepartedAt: Date | null;
  approvedAt: Date | null;
  /** The owning user's `users.status`. */
  ownerStatus: string;
}

export function expertIdentityState(input: ExpertIdentityStateInput): ExpertIdentityState | null {
  if (input.agencyId !== null) return null;
  if (input.agencyDepartedAt !== null) return 'dormant';
  if (input.approvedAt !== null && input.ownerStatus === 'active') return 'unfinished';
  return null;
}
