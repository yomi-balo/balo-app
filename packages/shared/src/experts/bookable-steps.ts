import type { ExpertChecklistItemKey, ExpertChecklistItems } from './checklist';

/**
 * BAL-706 — the three checklist items an expert can finish in place to become bookable, in the
 * order the steps block lists them. The other bookable inputs (profile, rate) are finished in
 * Settings, so they are reported through `blockedBeyondSteps` rather than as steps.
 */
export const BOOKABLE_STEP_KEYS = [
  'phone',
  'calendar',
  'availability',
] as const satisfies readonly ExpertChecklistItemKey[];

export type BookableStepKey = (typeof BOOKABLE_STEP_KEYS)[number];

/** Where the shared "Before you send" steps block is mounted. */
export const BOOKABLE_STEPS_SURFACES = ['eoi', 'case', 'settings'] as const;

export type BookableStepsSurface = (typeof BOOKABLE_STEPS_SURFACES)[number];

export interface BookableStepsStatus {
  readonly bookable: boolean;
  /** The in-place steps still failing, in `BOOKABLE_STEP_KEYS` order. */
  readonly missing: readonly BookableStepKey[];
  /**
   * What blocks bookability beyond the steps: an incomplete profile or rate, or an expert who is
   * not searchable (deleted or departed). `null` when only the steps (if anything) remain.
   */
  readonly blockedBeyondSteps: 'profile' | 'held' | null;
}

/**
 * Reduces the live BAL-414/ADR-1065 derivation to what the steps block and the Send gate need.
 * Pure: the caller supplies `items`, `searchable` and `bookable` from `deriveExpertChecklist`.
 */
export function deriveBookableSteps(input: {
  readonly items: ExpertChecklistItems;
  readonly searchable: boolean;
  readonly bookable: boolean;
}): BookableStepsStatus {
  const { items, searchable, bookable } = input;
  const missing = BOOKABLE_STEP_KEYS.filter((key) => !items[key]);

  let blockedBeyondSteps: BookableStepsStatus['blockedBeyondSteps'] = null;
  if (!items.profile || !items.rate) {
    blockedBeyondSteps = 'profile';
  } else if (!searchable) {
    blockedBeyondSteps = 'held';
  }

  return { bookable, missing, blockedBeyondSteps };
}
