/**
 * Every user-facing string on the starter suggestions page, from the design reference
 * (`request-starters-admin.jsx`). ⚠ pending-MJ: all of it awaits MJ's copy sign-off.
 */

export const PAGE_TITLE = 'Starter suggestions'; // pending-MJ
export const PAGE_INTRO =
  'The four options clients can start from when they describe a project. Balo learns new ones from submitted requests.'; // pending-MJ
export const READ_ONLY_NOTE =
  'You can see these options. Changing them needs the Manage starter suggestions permission.'; // pending-MJ

export const SHOWING_NOW_TITLE = 'Clients see these now'; // pending-MJ
export const SUGGESTIONS_TITLE = 'Suggested from requests'; // pending-MJ
export const SUGGESTIONS_WAITING = "Clients won't see these until they're approved."; // pending-MJ
export const SUGGESTIONS_EMPTY =
  "Nothing to review. New suggestions appear here when a request doesn't fit an existing option."; // pending-MJ
export const LIVE_TITLE = 'Live options'; // pending-MJ
export const LIVE_INTRO = 'Pinned options show first, then the rest in this order.'; // pending-MJ
export const AWAY_TITLE = 'Hidden and merged'; // pending-MJ
export const AWAY_INTRO =
  "Clients don't see these. Balo still recognises them, so they won't be suggested again."; // pending-MJ

export const NOT_CLOSE_TO_ANY = 'Not close to any existing option.'; // pending-MJ
export const AT_MINIMUM_NOTE = 'Clients always see four options, so add or approve another first.'; // pending-MJ
export const MERGE_EFFECT_FOLLOWUP =
  'Future requests like these count there too. You can undo this at any time.'; // pending-MJ
export const LABEL_TAKEN_ERROR = 'Another option already uses that label.'; // pending-MJ

export const DIALOG_WORDS = {
  new: { title: 'Add an option', save: 'Add option' },
  suggested: { title: 'Edit suggestion', save: 'Save and approve' },
  live: { title: 'Edit option', save: 'Save' },
} as const;

export type DialogKind = keyof typeof DIALOG_WORDS;

export const plural = (n: number, one: string, many: string): string =>
  `${n} ${n === 1 ? one : many}`;
export const requestsLabel = (n: number): string => plural(n, 'request', 'requests');
