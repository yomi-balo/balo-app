import { describe, it, expect } from 'vitest';
import { ADMIN_PARTY_OWNERSHIP_SERVER_EVENTS } from './admin-party-ownership';

describe('ADMIN_PARTY_OWNERSHIP_SERVER_EVENTS', () => {
  it('has exactly the expected keys', () => {
    expect(Object.keys(ADMIN_PARTY_OWNERSHIP_SERVER_EVENTS)).toEqual([
      'TRANSFERRED',
      'OWNER_ASSIGNED',
    ]);
  });

  it('maps TRANSFERRED to its snake_case event name', () => {
    expect(ADMIN_PARTY_OWNERSHIP_SERVER_EVENTS.TRANSFERRED).toBe(
      'admin_party_ownership_transferred'
    );
  });

  it('maps OWNER_ASSIGNED to its snake_case event name', () => {
    expect(ADMIN_PARTY_OWNERSHIP_SERVER_EVENTS.OWNER_ASSIGNED).toBe('admin_party_owner_assigned');
  });

  it('values follow the snake_case naming convention', () => {
    for (const value of Object.values(ADMIN_PARTY_OWNERSHIP_SERVER_EVENTS)) {
      expect(value).toMatch(/^[a-z]+(_[a-z]+)*$/);
    }
  });
});
