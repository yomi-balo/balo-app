import type { RequestStarterOrigin, RequestStarterPin } from '@balo/shared/project-requests';

/** Why a starter action failed, when the caller needs to react to it specifically. */
export type StarterActionFailureCode = 'denied' | 'below_minimum' | 'label_taken' | 'stale';

export type StarterActionResult =
  | { success: true; message: string }
  | { success: false; error: string; code?: StarterActionFailureCode };

/** One starter row, projected for the browser. Dates are plain Sydney `YYYY-MM-DD` strings. */
export interface StarterDto {
  id: string;
  label: string;
  text: string;
  origin: RequestStarterOrigin;
  sortOrder: number;
  pin: RequestStarterPin | null;
  /** The live-or-not starter the matching model judged nearest, when it named one. */
  closestStarterId: string | null;
}

/** A starter's counts, rolled up through every starter merged into it. */
export interface StarterCountsDto {
  last90Days: number;
  allTime: number;
}

/** One of the up-to-four starters a client sees today. */
export interface ShownStarterDto {
  id: string;
  label: string;
  /** Set when an active pin put it here, so the card reads "Pinned until 31 Jan". */
  pinnedUntilLabel: string | null;
  last90Days: number;
}

export interface MatchedRequestDto {
  projectRequestId: string;
  title: string;
  /** "Company, 18 Dec": the company, then the Sydney day it was submitted. */
  meta: string;
}

export interface SuggestionDto extends StarterDto, StarterCountsDto {
  companyCount: number;
  closestStarterLabel: string | null;
  requests: MatchedRequestDto[];
}

export interface LiveStarterDto extends StarterDto, StarterCountsDto {
  /** "Showing first" … "Showing fourth", or "Not showing". */
  placement: string;
  /** "Pinned until 31 Jan" / "Pinned from 5 Jan", or null (none, or already ended). */
  pinLine: string | null;
}

export interface AwayStarterDto {
  id: string;
  label: string;
  allTime: number;
  /** Set when merged: the live-or-not target the count moved to. */
  mergedIntoLabel: string | null;
}

export interface MergeTargetDto {
  id: string;
  label: string;
  allTime: number;
}

export interface StartersAdminView {
  shownNow: ShownStarterDto[];
  suggestions: SuggestionDto[];
  live: LiveStarterDto[];
  away: AwayStarterDto[];
  /** Live starters, for the merge dialog's targets. Same order as `live`. */
  mergeTargets: MergeTargetDto[];
}
