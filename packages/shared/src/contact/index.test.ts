import { describe, it, expect } from 'vitest';
import {
  CONTACT_FIELD_LIMITS,
  CONTACT_INBOX_EMAIL,
  CONTACT_TOPICS,
  CONTACT_TOPIC_LABELS,
} from './index';

describe('contact constants', () => {
  it('pins the inbox address', () => {
    expect(CONTACT_INBOX_EMAIL).toBe('support@balo.expert');
  });

  it('pins the topic tuple in order', () => {
    expect(CONTACT_TOPICS).toEqual(['help', 'ae', 'expert', 'other']);
  });

  it.each(CONTACT_TOPICS)('has a non-empty label for %s', (topic) => {
    expect(CONTACT_TOPIC_LABELS[topic].length).toBeGreaterThan(0);
  });

  it('labels exactly the topics in the tuple', () => {
    expect(Object.keys(CONTACT_TOPIC_LABELS).sort()).toEqual([...CONTACT_TOPICS].sort());
  });

  it('keeps the typographic apostrophe in the AE label', () => {
    expect(CONTACT_TOPIC_LABELS.ae).toBe('I’m a Salesforce AE');
  });

  it('pins the field limits', () => {
    expect(CONTACT_FIELD_LIMITS).toEqual({
      nameMax: 120,
      companyMax: 160,
      messageMin: 10,
      messageMax: 4000,
      emailMax: 254,
    });
  });
});
