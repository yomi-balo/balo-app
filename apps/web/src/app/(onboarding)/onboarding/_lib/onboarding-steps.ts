/**
 * BAL-699 — the onboarding wizard's step sequence, as data. The step count the progress bar and
 * the "Step N of M" caption show is the length of this list, never a hard-coded number, so a branch
 * that adds a step cannot leave the count behind.
 *
 * Both branches share `[name] welcome timezone intent`. The client branch ends at `company`; the
 * expert branch continues with the consulting question and, on "No", the agency set-up. (A "Yes"
 * leaves the wizard for `/expert/apply` at the consulting step, so `agency_setup` is the last
 * step only for someone who manages a team.)
 */
export type OnboardingStepKey =
  | 'name'
  | 'welcome'
  | 'timezone'
  | 'intent'
  | 'company'
  | 'consulting'
  | 'agency_setup';

export type OnboardingBranch = 'client' | 'expert';

const SHARED_STEPS: readonly OnboardingStepKey[] = ['welcome', 'timezone', 'intent'];

const BRANCH_STEPS: Record<OnboardingBranch, readonly OnboardingStepKey[]> = {
  client: ['company'],
  expert: ['consulting', 'agency_setup'],
};

export function buildOnboardingSteps({
  needsNameStep,
  branch,
}: Readonly<{
  needsNameStep: boolean;
  branch: OnboardingBranch;
}>): readonly OnboardingStepKey[] {
  return [...(needsNameStep ? (['name'] as const) : []), ...SHARED_STEPS, ...BRANCH_STEPS[branch]];
}

/** `'expert'` only on an exact match; anything else (absent, mistyped, hostile) is the client branch. */
export function parseOnboardingBranch(raw: string | null): OnboardingBranch {
  return raw === 'expert' ? 'expert' : 'client';
}
