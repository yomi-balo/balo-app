/** One approved, public expert on the staff featuring page, projected for the browser. */
export interface FeaturingCandidateDto {
  expertProfileId: string;
  username: string;
  /** Display name, or the username when the expert has no name on file. */
  name: string;
  headline: string | null;
  /** Upper-case ISO alpha-2, or `null` when the expert set no country. */
  countryCode: string | null;
  featured: boolean;
}

export type FeaturingFailureCode = 'denied' | 'not_eligible';

export type FeaturingActionResult =
  | { success: true; message: string }
  | { success: false; error: string; code?: FeaturingFailureCode };
