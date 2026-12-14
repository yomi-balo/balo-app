/**
 * `case.awaiting_expert_reply` — the warning chips the admin queue row and the admin email show
 * beside a client's unanswered first message. Each one names a reason the expert may not see or
 * answer it soon. Only a tag that holds is ever shown: there are no positive "Signed in" or
 * "Bookable" chips.
 */
export const CASE_AWAITING_REPLY_TAGS = {
  notSignedIn: 'Not signed in to new Balo',
  noCalendar: 'No calendar',
} as const;

export interface CaseAwaitingReplyTagInput {
  readonly expertSignedIn: boolean;
  readonly expertHasCalendar: boolean;
}

/** The tags that hold for this expert, in display order. Empty when neither does. */
export function caseAwaitingReplyTags(input: CaseAwaitingReplyTagInput): string[] {
  const tags: string[] = [];
  if (!input.expertSignedIn) tags.push(CASE_AWAITING_REPLY_TAGS.notSignedIn);
  if (!input.expertHasCalendar) tags.push(CASE_AWAITING_REPLY_TAGS.noCalendar);
  return tags;
}
