import { describe, it, expect } from 'vitest';
import { PROPOSAL_SHARING_SERVER_EVENTS } from './proposal-sharing';

describe('PROPOSAL_SHARING_SERVER_EVENTS', () => {
  it('has exactly the expected keys', () => {
    expect(Object.keys(PROPOSAL_SHARING_SERVER_EVENTS)).toEqual([
      'SENT_TO_CONTACT',
      'CONTACT_LINK_OPENED',
    ]);
  });

  it('maps each constant to its snake_case event name', () => {
    expect(PROPOSAL_SHARING_SERVER_EVENTS.SENT_TO_CONTACT).toBe('proposal_sent_to_contact');
    expect(PROPOSAL_SHARING_SERVER_EVENTS.CONTACT_LINK_OPENED).toBe('proposal_contact_link_opened');
  });

  it('prefixes every value with the feature name in snake_case', () => {
    for (const value of Object.values(PROPOSAL_SHARING_SERVER_EVENTS)) {
      expect(value).toMatch(/^proposal_[a-z]+(_[a-z]+)*$/);
    }
  });
});
