/** One flagged expert on the staff featuring page, projected for the browser. */
export interface FeaturedExpertDto {
  expertProfileId: string;
  username: string;
  /** Display name, or the username when the expert has no name on file. */
  name: string;
  headline: string | null;
  /** Upper-case ISO alpha-2, or `null` when the expert set no country. */
  countryCode: string | null;
  /** A resolved image URL, or `null` when the expert has no photo. */
  avatarUrl: string | null;
  /** False when the expert's public page does not resolve right now. */
  isPublic: boolean;
}

/** One search hit. Search only returns public experts, so there is no `isPublic`. */
export type FeaturingSearchResultDto = Omit<FeaturedExpertDto, 'isPublic'>;

export type FeaturingSource = 'search' | 'list' | 'undo';

export type FeaturingFailureCode = 'denied' | 'not_eligible' | 'pool_full';

export type FeaturingActionResult =
  | { success: true; changed: true }
  | { success: true; changed: false; message: string }
  | { success: false; error: string; code?: FeaturingFailureCode };

export type FeaturingSearchActionResult =
  | { success: true; results: FeaturingSearchResultDto[] }
  | { success: false; error: string };
