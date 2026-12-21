import { describe, it, expect } from 'vitest';
import { PROPOSAL_SHARING_EVENTS, PROPOSAL_SHARING_SERVER_EVENTS } from './proposal-sharing';

const sortedKeys = (record: Record<string, string>): string[] =>
  Object.keys(record).sort((a, b) => a.localeCompare(b));

describe('PROPOSAL_SHARING_EVENTS', () => {
  it('has exactly the expected client keys', () => {
    expect(sortedKeys(PROPOSAL_SHARING_EVENTS)).toEqual(['CONTACT_ACTION_CLICKED']);
  });

  it('maps each constant to its snake_case event name', () => {
    expect(PROPOSAL_SHARING_EVENTS.CONTACT_ACTION_CLICKED).toBe('proposal_contact_action_clicked');
  });
});

describe('PROPOSAL_SHARING_SERVER_EVENTS', () => {
  it('has exactly the expected server keys', () => {
    expect(sortedKeys(PROPOSAL_SHARING_SERVER_EVENTS)).toEqual([
      'COLLEAGUE_JOINED',
      'COMPANY_CLAIMED',
      'CONTACT_LINK_OPENED',
      'CONTACT_LINK_REFRESHED',
      'CONTACT_SIGNED_IN',
      'EXPERT_INVITED_TO_PROPOSE',
      'OUTSIDER_BLOCKED',
      'REVISION_REQUESTED_BY_STAFF',
      'SENT_TO_CONTACT',
    ]);
  });

  it('maps each constant to its snake_case event name', () => {
    expect(PROPOSAL_SHARING_SERVER_EVENTS.SENT_TO_CONTACT).toBe('proposal_sent_to_contact');
    expect(PROPOSAL_SHARING_SERVER_EVENTS.CONTACT_LINK_OPENED).toBe('proposal_contact_link_opened');
    expect(PROPOSAL_SHARING_SERVER_EVENTS.CONTACT_SIGNED_IN).toBe('proposal_contact_signed_in');
    expect(PROPOSAL_SHARING_SERVER_EVENTS.COMPANY_CLAIMED).toBe('company_claimed');
    expect(PROPOSAL_SHARING_SERVER_EVENTS.CONTACT_LINK_REFRESHED).toBe(
      'proposal_contact_link_refreshed'
    );
    expect(PROPOSAL_SHARING_SERVER_EVENTS.COLLEAGUE_JOINED).toBe('proposal_colleague_joined');
    expect(PROPOSAL_SHARING_SERVER_EVENTS.OUTSIDER_BLOCKED).toBe('proposal_outsider_blocked');
    expect(PROPOSAL_SHARING_SERVER_EVENTS.EXPERT_INVITED_TO_PROPOSE).toBe(
      'expert_invited_to_propose'
    );
    expect(PROPOSAL_SHARING_SERVER_EVENTS.REVISION_REQUESTED_BY_STAFF).toBe(
      'proposal_revision_requested_by_staff'
    );
  });

  it('prefixes every proposal event with the feature name in snake_case', () => {
    const {
      COMPANY_CLAIMED: _companyClaimed,
      EXPERT_INVITED_TO_PROPOSE: _expertInvitedToPropose,
      ...proposalEvents
    } = PROPOSAL_SHARING_SERVER_EVENTS;
    for (const value of [
      ...Object.values(proposalEvents),
      ...Object.values(PROPOSAL_SHARING_EVENTS),
    ]) {
      expect(value).toMatch(/^proposal_[a-z]+(_[a-z]+)*$/);
    }
  });

  it('never shares a value with the client namespace', () => {
    const client = new Set<string>(Object.values(PROPOSAL_SHARING_EVENTS));
    for (const value of Object.values(PROPOSAL_SHARING_SERVER_EVENTS)) {
      expect(client.has(value)).toBe(false);
    }
  });
});
