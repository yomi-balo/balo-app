/**
 * BAL-724 — the start-action refusals the panel has to tell apart. The actions answer with a
 * message, not a code, so the panel compares it; `brief-start-errors.test.ts` pins each constant to
 * what the real action returns. Imports nothing, so client components can read it.
 */

/** The hourly limit: trying again straight away cannot work. */
export const BRIEF_RATE_LIMITED_ERROR =
  "You've generated a lot of briefs in the last hour — give it a few minutes and try again.";

/** The draft being answered is not one this requester can answer, so it must not be re-sent. */
export const BRIEF_FOLLOW_UP_REJECTED_ERROR =
  'Something went wrong — try drafting your brief again.';
