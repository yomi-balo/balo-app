/**
 * Where a party's team list (members, domains and join requests) lives. An agency's team is a tab
 * of Expert Settings; a company's has its own page. A payload with no party type reads as a company.
 */
export function teamSettingsPath(partyType: unknown): string {
  return partyType === 'agency' ? '/expert/settings?tab=team' : '/settings/team';
}
