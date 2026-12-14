/** The two `users` columns the "has signed in to the new Balo" question reads. */
export interface ExpertSignInFacts {
  /** `users.legacy_bubble_id` — non-null for an expert migrated from the old platform. */
  readonly legacyBubbleId: string | null;
  /** `users.last_active_at` — stamped on every sign-in method; null until the first one. */
  readonly lastActiveAt: Date | null;
}

/**
 * Whether an expert has signed in to the new Balo. The one definition, shared by the open-case
 * action, the admin-alert finder and the first-reply analytics.
 *
 * An expert who never came from the old platform (`legacyBubbleId === null`) signed up here, so
 * they have by definition. A migrated expert counts only once they have signed in.
 */
export function expertHasSignedInToNewBalo(facts: ExpertSignInFacts): boolean {
  return facts.legacyBubbleId === null || facts.lastActiveAt !== null;
}
