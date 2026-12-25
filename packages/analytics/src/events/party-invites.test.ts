import { describe, it, expect } from 'vitest';
import {
  PARTY_INVITE_EVENTS,
  PARTY_INVITE_SERVER_EVENTS,
  PARTY_INVITE_SURFACES,
} from './party-invites';

describe('PARTY_INVITE_SURFACES', () => {
  it('lists the team page and the request-sent screen', () => {
    expect([...PARTY_INVITE_SURFACES]).toEqual(['team', 'request_sent']);
  });
});

describe('PARTY_INVITE_EVENTS', () => {
  it('exposes exactly the BAL-689 client event', () => {
    expect(Object.keys(PARTY_INVITE_EVENTS).sort((a, b) => a.localeCompare(b))).toEqual([
      'REJECTED_INLINE',
    ]);
    expect(PARTY_INVITE_EVENTS.REJECTED_INLINE).toBe('party_invite_rejected_inline');
  });

  it('uses the party_invite_ prefix', () => {
    for (const value of Object.values(PARTY_INVITE_EVENTS)) {
      expect(value).toMatch(/^party_invite_[a-z]+(_[a-z]+)*$/);
    }
  });
});

describe('PARTY_INVITE_SERVER_EVENTS', () => {
  it('exposes exactly the BAL-689 server events', () => {
    expect(Object.keys(PARTY_INVITE_SERVER_EVENTS).sort((a, b) => a.localeCompare(b))).toEqual([
      'ACCEPTED',
      'CANCELLED',
      'RESENT',
      'SENT',
    ]);
    expect(PARTY_INVITE_SERVER_EVENTS.SENT).toBe('party_invite_sent');
    expect(PARTY_INVITE_SERVER_EVENTS.RESENT).toBe('party_invite_resent');
    expect(PARTY_INVITE_SERVER_EVENTS.CANCELLED).toBe('party_invite_cancelled');
    expect(PARTY_INVITE_SERVER_EVENTS.ACCEPTED).toBe('party_invite_accepted');
  });

  it('uses the party_invite_ prefix', () => {
    for (const value of Object.values(PARTY_INVITE_SERVER_EVENTS)) {
      expect(value).toMatch(/^party_invite_[a-z]+(_[a-z]+)*$/);
    }
  });
});
