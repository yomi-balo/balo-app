import { describe, it, expect } from 'vitest';
import { ADMIN_HOME_FEATURING_SERVER_EVENTS } from './admin-home-featuring';

describe('ADMIN_HOME_FEATURING_SERVER_EVENTS', () => {
  it('has exactly the expected keys', () => {
    expect(Object.keys(ADMIN_HOME_FEATURING_SERVER_EVENTS)).toEqual(['EXPERT_FEATURING_CHANGED']);
  });

  it('maps the key to its snake_case event name', () => {
    expect(ADMIN_HOME_FEATURING_SERVER_EVENTS.EXPERT_FEATURING_CHANGED).toBe(
      'admin_home_featured_expert_changed'
    );
  });

  it('values follow the snake_case naming convention', () => {
    for (const value of Object.values(ADMIN_HOME_FEATURING_SERVER_EVENTS)) {
      expect(value).toMatch(/^[a-z]+(_[a-z]+)*$/);
    }
  });
});
