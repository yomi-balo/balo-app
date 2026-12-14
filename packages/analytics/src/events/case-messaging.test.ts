import { describe, it, expect } from 'vitest';
import {
  CASE_MESSAGING_EVENTS,
  CASE_MESSAGING_SERVER_EVENTS,
  type CaseMessagingEventMap,
  type CaseMessagingServerEventMap,
} from './case-messaging';

describe('CASE_MESSAGING_EVENTS', () => {
  it('maps each constant to its exact snake_case event name', () => {
    expect(CASE_MESSAGING_EVENTS).toEqual({
      EXPERT_MESSAGE_COMPOSER_OPENED: 'expert_message_composer_opened',
      CASE_MESSAGE_SENT_FIRST: 'case_message_sent_first',
    });
  });

  it('types the composer-opened and first-send payloads', () => {
    const opened: CaseMessagingEventMap['expert_message_composer_opened'] = {
      expert_id: 'e1',
      source: 'paused',
    };
    const sent: CaseMessagingEventMap['case_message_sent_first'] = {
      expert_id: 'e1',
      bookable: false,
    };
    expect(opened.source).toBe('paused');
    expect(sent.bookable).toBe(false);
  });
});

describe('CASE_MESSAGING_SERVER_EVENTS', () => {
  it('maps each constant to its exact snake_case event name', () => {
    expect(CASE_MESSAGING_SERVER_EVENTS).toEqual({
      CASE_OPENED_BY_MESSAGE: 'case_opened_by_message',
      CASE_FIRST_EXPERT_REPLY: 'case_first_expert_reply',
    });
  });

  it('keeps the two families disjoint', () => {
    const client = new Set<string>(Object.values(CASE_MESSAGING_EVENTS));
    for (const value of Object.values(CASE_MESSAGING_SERVER_EVENTS)) {
      expect(client.has(value)).toBe(false);
    }
  });

  it('types both server payloads, each with a distinct_id', () => {
    const opened: CaseMessagingServerEventMap['case_opened_by_message'] = {
      expert_id: 'e1',
      company_id: 'c1',
      expert_signed_in: false,
      engagement_id: 'eng1',
      distinct_id: 'u1',
    };
    const replied: CaseMessagingServerEventMap['case_first_expert_reply'] = {
      minutes_to_reply: 42,
      expert_signed_in: true,
      engagement_id: 'eng1',
      distinct_id: 'u2',
    };
    expect(opened.distinct_id).toBe('u1');
    expect(replied.minutes_to_reply).toBe(42);
  });
});
