/**
 * BAL-689 — client-safe shapes for the invitee's side of an own-domain invite (the accept
 * screen and the onboarding company step's invited variant). Type-only: nothing here may import
 * a `@balo/db` value or a server module.
 */

/** A waiting invite to a company, as the invitee is shown it. Dates are ISO strings. */
export interface InvitedCompanyView {
  inviteId: string;
  companyName: string;
  inviterName: string;
  teammateCount: number;
  expiresAt: string;
}

/** What the accept route renders, one arm per screen state. */
export type InviteAcceptView =
  | { state: 'closed' }
  | { state: 'other'; maskedEmail: string; signedInAs: string; inviteId: string }
  | { state: 'unverified'; email: string; expiresAt: string }
  | { state: 'already'; companyName: string; workspaceKey: string }
  | {
      state: 'expired';
      companyName: string;
      inviterName: string;
      inviterFirstName: string;
      sentAt: string;
    }
  | ({ state: 'ready'; email: string } & InvitedCompanyView);
