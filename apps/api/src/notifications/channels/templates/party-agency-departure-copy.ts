/**
 * Shared wording for an agency member's departure (removed or left), used by the admin email and
 * the in-app copy so the two never drift.
 */

/** The "N pieces of their work need an expert" sentence; only called when `count > 0`. */
export function liveWorkNeedsExpertSentence(count: number): string {
  const subject =
    count === 1 ? 'One piece of their work needs' : `${count} pieces of their work need`;
  return `${subject} an expert. They're listed under Needs an expert on the Team tab. You and the other admins can host and manage them in the meantime.`;
}

/** The admin-facing handover line for a departure: the count sentence, or the all-clear. */
export function departureHandoverLine(liveWorkCount: number): string {
  return liveWorkCount > 0
    ? liveWorkNeedsExpertSentence(liveWorkCount)
    : 'Nothing of theirs needs handing over.';
}
