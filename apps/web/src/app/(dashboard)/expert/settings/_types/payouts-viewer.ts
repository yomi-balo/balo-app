/**
 * Who is looking at the Payouts tab, and so which of its three faces they get (ADR-1034).
 * Payout details belong to the agency, so the tab is a form for whoever manages billing and a
 * read-only note for everyone else.
 *
 * - `solo`: an agency of one consultant (or a legacy profile with no agency yet). Sees today's tab
 *   and no mention of an agency.
 * - `manager`: holds `manage_billing` on an agency that is not solo. Edits the agency's details,
 *   unless `locked`: the agency has no approved expert yet (BAL-699), so the form is replaced by
 *   a note saying details open once one is approved. `inReviewCount` is how many are waiting.
 * - `member`: any other agency member. Sees who is paid and who manages it, never bank data.
 *   `consults` is false for a member with no expert profile, whose copy then speaks of the
 *   agency's experts rather than their own work. `hasApprovedExpert` is false until one of the
 *   agency's experts is approved: details cannot be added before then, so the note says so
 *   instead of asking anyone to add them.
 *
 * `agencyRole` is an analytics value only. It is never compared.
 */
export type PayoutsViewer =
  | { kind: 'solo'; agencyRole: string | null }
  | {
      kind: 'manager';
      agencyName: string;
      agencyRole: string | null;
      locked: { inReviewCount: number } | null;
    }
  | {
      kind: 'member';
      agencyName: string;
      ownerName: string | null;
      soleManager: boolean;
      agencyHasDetails: boolean;
      hasApprovedExpert: boolean;
      consults: boolean;
    };

export const DEFAULT_PAYOUTS_VIEWER: PayoutsViewer = { kind: 'solo', agencyRole: null };
