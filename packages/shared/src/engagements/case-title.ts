/**
 * `case_title` is an UNCAPPED `text` column, but the publish schema caps it at 200 and
 * `publishNotificationEvent` SWALLOWS a 400 — so a long title would silently mean no close
 * email at all. Truncating here is the difference between a slightly shortened subject line
 * and a missing email.
 */
export const CASE_TITLE_MAX = 200;

export function capCaseTitle(title: string): string {
  if (title.length <= CASE_TITLE_MAX) return title;
  return title.slice(0, CASE_TITLE_MAX - 1) + '…';
}
