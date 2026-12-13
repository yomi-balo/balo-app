import { describe, it, expect } from 'vitest';
import { ADMIN_EXPERT_IDENTITY_SERVER_EVENTS } from './admin-expert-identity';

describe('ADMIN_EXPERT_IDENTITY_SERVER_EVENTS', () => {
  it('has exactly the expected keys', () => {
    expect(Object.keys(ADMIN_EXPERT_IDENTITY_SERVER_EVENTS)).toEqual([
      'PROFILE_REATTACHED',
      'MEMBERSHIP_RESTORED',
    ]);
  });

  it('maps each key to its snake_case event name', () => {
    expect(ADMIN_EXPERT_IDENTITY_SERVER_EVENTS.PROFILE_REATTACHED).toBe(
      'admin_expert_profile_reattached'
    );
    expect(ADMIN_EXPERT_IDENTITY_SERVER_EVENTS.MEMBERSHIP_RESTORED).toBe(
      'admin_agency_membership_restored'
    );
  });

  it('values follow the snake_case naming convention', () => {
    for (const value of Object.values(ADMIN_EXPERT_IDENTITY_SERVER_EVENTS)) {
      expect(value).toMatch(/^[a-z]+(_[a-z]+)*$/);
    }
  });
});
