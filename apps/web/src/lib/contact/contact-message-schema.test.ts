import { describe, expect, it } from 'vitest';
import { CONTACT_FIELD_LIMITS, CONTACT_TOPICS } from '@balo/shared/contact';
import {
  CONTACT_FIELD_ERRORS,
  contactFieldErrors,
  contactMessageSchema,
  type ContactMessageInput,
} from './contact-message-schema';

const valid: ContactMessageInput = {
  topic: 'help',
  name: 'Dana Smith',
  email: 'dana@northwind.com',
  company: 'Northwind',
  message: 'We need a Sales Cloud rollout.',
};

function parse(
  overrides: Partial<ContactMessageInput> = {}
): ReturnType<typeof contactMessageSchema.safeParse> {
  return contactMessageSchema.safeParse({ ...valid, ...overrides });
}

describe('contactMessageSchema', () => {
  it('accepts a valid message', () => {
    const result = parse();
    expect(result.success).toBe(true);
    expect(result.data).toMatchObject({ topic: 'help', name: 'Dana Smith', company: 'Northwind' });
  });

  it.each(CONTACT_TOPICS)('accepts the %s topic', (topic) => {
    expect(parse({ topic }).success).toBe(true);
  });

  it('rejects an unknown topic', () => {
    const result = parse({ topic: 'sales' as never });
    expect(result.success).toBe(false);
  });

  describe('name', () => {
    it('trims and strips control and format characters', () => {
      const result = parse({ name: '  Da\u0000na\u200B Smith\n ' });
      expect(result.data?.name).toBe('Dana Smith');
    });

    it('rejects a name that is blank after stripping', () => {
      expect(parse({ name: ' \u200B\u0007 ' }).success).toBe(false);
    });

    it('accepts exactly the max and rejects one over', () => {
      expect(parse({ name: 'a'.repeat(CONTACT_FIELD_LIMITS.nameMax) }).success).toBe(true);
      expect(parse({ name: 'a'.repeat(CONTACT_FIELD_LIMITS.nameMax + 1) }).success).toBe(false);
    });
  });

  describe('email', () => {
    it('trims and lowercases', () => {
      expect(parse({ email: '  Dana@Northwind.COM ' }).data?.email).toBe('dana@northwind.com');
    });

    it('rejects a malformed address', () => {
      expect(parse({ email: 'not-an-email' }).success).toBe(false);
    });

    it('rejects an address over the max length', () => {
      const long = `${'a'.repeat(CONTACT_FIELD_LIMITS.emailMax)}@x.com`;
      expect(parse({ email: long }).success).toBe(false);
    });
  });

  describe('company', () => {
    it.each(['', '   '])('turns %j into null', (company) => {
      expect(parse({ company }).data?.company).toBeNull();
    });

    it('trims a given company', () => {
      expect(parse({ company: '  Northwind ' }).data?.company).toBe('Northwind');
    });

    it('rejects a company over the max', () => {
      expect(parse({ company: 'a'.repeat(CONTACT_FIELD_LIMITS.companyMax + 1) }).success).toBe(
        false
      );
    });
  });

  describe('message', () => {
    it('rejects a message under the minimum after trimming', () => {
      expect(
        parse({ message: `  ${'a'.repeat(CONTACT_FIELD_LIMITS.messageMin - 1)}  ` }).success
      ).toBe(false);
    });

    it('accepts the minimum and the maximum', () => {
      expect(parse({ message: 'a'.repeat(CONTACT_FIELD_LIMITS.messageMin) }).success).toBe(true);
      expect(parse({ message: 'a'.repeat(CONTACT_FIELD_LIMITS.messageMax) }).success).toBe(true);
    });

    it('rejects a message over the maximum', () => {
      expect(parse({ message: 'a'.repeat(CONTACT_FIELD_LIMITS.messageMax + 1) }).success).toBe(
        false
      );
    });
  });

  it('strips NUL from the message and company before measuring them', () => {
    const result = parse({
      company: ' North\u0000wind\u0000 ',
      message: '\u0000 We need a rollout. ',
    });
    expect(result.data?.company).toBe('Northwind');
    expect(result.data?.message).toBe('We need a rollout.');
    expect(parse({ company: '\u0000\u0000' }).data?.company).toBeNull();
    expect(parse({ message: `${'\u0000'.repeat(20)}short` }).success).toBe(false);
  });

  it('passes the honeypot value through untouched', () => {
    expect(parse({ bot_trap: 'http://spam.example' }).data?.bot_trap).toBe('http://spam.example');
  });
});

describe('contactFieldErrors', () => {
  it('maps the first message of each failing field', () => {
    const result = parse({ name: '', email: 'nope', message: 'short' });
    expect(result.success).toBe(false);
    if (result.success) return;
    expect(contactFieldErrors(result.error)).toEqual({
      name: CONTACT_FIELD_ERRORS.name,
      email: CONTACT_FIELD_ERRORS.email,
      message: CONTACT_FIELD_ERRORS.messageShort,
    });
  });

  it('reports a bad topic under the topic field', () => {
    const result = parse({ topic: 'x' as never });
    if (result.success) throw new Error('expected a failure');
    expect(contactFieldErrors(result.error).topic).toBe(CONTACT_FIELD_ERRORS.topic);
  });
});
