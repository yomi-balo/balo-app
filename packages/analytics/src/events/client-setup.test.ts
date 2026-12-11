import { describe, it, expect } from 'vitest';
import { CLIENT_SETUP_SERVER_EVENTS } from './client-setup';

describe('CLIENT_SETUP_SERVER_EVENTS', () => {
  it('has exactly the expected keys', () => {
    expect(Object.keys(CLIENT_SETUP_SERVER_EVENTS)).toEqual([
      'COMPLETED',
      'BLOCKED_EXISTING_COMPANY',
    ]);
  });

  it('maps each constant to its snake_case event name', () => {
    expect(CLIENT_SETUP_SERVER_EVENTS.COMPLETED).toBe('client_setup_completed');
    expect(CLIENT_SETUP_SERVER_EVENTS.BLOCKED_EXISTING_COMPANY).toBe(
      'client_setup_blocked_existing_company'
    );
  });

  it('values follow the snake_case naming convention', () => {
    for (const value of Object.values(CLIENT_SETUP_SERVER_EVENTS)) {
      expect(value).toMatch(/^[a-z]+(_[a-z]+)*$/);
    }
  });
});
