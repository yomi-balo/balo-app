import { describe, it, expect } from 'vitest';
import { INBOUND_EMAIL_SERVER_EVENTS } from './inbound-email';

describe('INBOUND_EMAIL_SERVER_EVENTS', () => {
  it('has exactly the expected keys', () => {
    expect(Object.keys(INBOUND_EMAIL_SERVER_EVENTS).sort((a, b) => a.localeCompare(b))).toEqual([
      'REPLY_DROPPED',
      'REPLY_RECEIVED',
    ]);
  });

  it('maps each constant to its snake_case event name', () => {
    expect(INBOUND_EMAIL_SERVER_EVENTS.REPLY_RECEIVED).toBe('inbound_reply_received');
    expect(INBOUND_EMAIL_SERVER_EVENTS.REPLY_DROPPED).toBe('inbound_reply_dropped');
  });

  it('every value carries the inbound_ prefix and is snake_case', () => {
    for (const value of Object.values(INBOUND_EMAIL_SERVER_EVENTS)) {
      expect(value).toMatch(/^inbound_[a-z]+(_[a-z]+)*$/);
    }
  });
});
