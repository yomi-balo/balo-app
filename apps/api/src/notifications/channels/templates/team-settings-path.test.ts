import { describe, expect, it } from 'vitest';
import { teamSettingsPath } from './team-settings-path.js';

describe('teamSettingsPath', () => {
  it('points an agency at the Team tab of Expert Settings', () => {
    expect(teamSettingsPath('agency')).toBe('/expert/settings?tab=team');
  });

  it('points a company at its team page', () => {
    expect(teamSettingsPath('company')).toBe('/settings/team');
  });

  it('reads an unknown or missing party type as a company', () => {
    expect(teamSettingsPath(undefined)).toBe('/settings/team');
    expect(teamSettingsPath('organization')).toBe('/settings/team');
  });
});
