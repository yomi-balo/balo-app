/**
 * Who is looking at the Payouts tab, and so which of its three faces they get (ADR-1034).
 * Payout details belong to the agency, so the tab is a form for whoever manages billing and a
 * read-only note for everyone else.
 *
 * - `solo`: an agency of one (or a legacy profile with no agency yet). Sees today's tab and no
 *   mention of an agency.
 * - `manager`: holds `manage_billing` on an agency with other members. Edits the agency's details.
 * - `member`: any other agency member. Sees who is paid and who manages it, never bank data.
 *
 * `agencyRole` is an analytics value only. It is never compared.
 */
export type PayoutsViewer =
  | { kind: 'solo'; agencyRole: string | null }
  | { kind: 'manager'; agencyName: string; agencyRole: string | null }
  | {
      kind: 'member';
      agencyName: string;
      ownerName: string | null;
      soleManager: boolean;
      agencyHasDetails: boolean;
    };

export const DEFAULT_PAYOUTS_VIEWER: PayoutsViewer = { kind: 'solo', agencyRole: null };
