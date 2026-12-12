import { describe, it, expect } from 'vitest';
import { PARTY_MEMBERS_EVENTS, PARTY_MEMBERS_SERVER_EVENTS } from './party-members';

describe('PARTY_MEMBERS_EVENTS', () => {
  it('exposes exactly the BAL-684 client event', () => {
    expect(Object.keys(PARTY_MEMBERS_EVENTS).sort((a, b) => a.localeCompare(b))).toEqual([
      'LIST_VIEWED',
    ]);
    expect(PARTY_MEMBERS_EVENTS.LIST_VIEWED).toBe('party_member_list_viewed');
  });

  it('uses the party_member_ prefix', () => {
    for (const value of Object.values(PARTY_MEMBERS_EVENTS)) {
      expect(value).toMatch(/^party_member_[a-z]+(_[a-z]+)*$/);
    }
  });
});

describe('PARTY_MEMBERS_SERVER_EVENTS', () => {
  it('exposes exactly the BAL-684, BAL-690 and BAL-685 server events', () => {
    expect(Object.keys(PARTY_MEMBERS_SERVER_EVENTS).sort((a, b) => a.localeCompare(b))).toEqual([
      'MEMBER_LEFT',
      'MEMBER_REMOVED',
      'ROLE_CHANGED',
    ]);
    expect(PARTY_MEMBERS_SERVER_EVENTS.ROLE_CHANGED).toBe('party_member_role_changed');
    expect(PARTY_MEMBERS_SERVER_EVENTS.MEMBER_REMOVED).toBe('party_member_removed');
    expect(PARTY_MEMBERS_SERVER_EVENTS.MEMBER_LEFT).toBe('party_member_left');
  });

  it('uses the party_member_ prefix', () => {
    for (const value of Object.values(PARTY_MEMBERS_SERVER_EVENTS)) {
      expect(value).toMatch(/^party_member_[a-z]+(_[a-z]+)*$/);
    }
  });
});
