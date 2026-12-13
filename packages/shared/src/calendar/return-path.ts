import { EXPERT_CALENDAR_SETTINGS_PATH } from './settings-path';

/**
 * BAL-706 — where a calendar connect started from, so the OAuth callback can send the expert back
 * there. Only a project request or a case page is allowed: exactly `/projects/<uuid>` or
 * `/cases/<uuid>`, with no query, fragment or trailing slash. Anything else falls back to the
 * Schedule settings path, so a signed or submitted value can never redirect off-platform.
 *
 * The pattern has fixed-width groups and no nested quantifiers, so it runs in linear time.
 */
const CALENDAR_RETURN_PATH_PATTERN =
  /^\/(?:projects|cases)\/[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function isAllowedCalendarReturnPath(value: string): boolean {
  return CALENDAR_RETURN_PATH_PATTERN.test(value);
}

/**
 * The web path the callback redirects to: `returnTo` when allowed, else the Schedule settings
 * path, followed by `params` as a query string (joined with `&` when the base already has one).
 */
export function calendarCallbackPath(
  returnTo: string | undefined,
  params: Readonly<Record<string, string>>
): string {
  const base =
    returnTo !== undefined && isAllowedCalendarReturnPath(returnTo)
      ? returnTo
      : EXPERT_CALENDAR_SETTINGS_PATH;
  const separator = base.includes('?') ? '&' : '?';
  return `${base}${separator}${new URLSearchParams(params).toString()}`;
}
