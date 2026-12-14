import { describe, expect, it } from 'vitest';
import {
  OPEN_CASE_FAILURE_COPY,
  OPEN_CASE_MESSAGE_MAX,
  openCaseByMessageSchema,
  validateOpenCaseFields,
} from './open-case-by-message-schema';

const VALID = {
  expertProfileId: '11111111-1111-4111-8111-111111111111',
  title: 'Sharing rules are slow',
  message: 'Our org has about 40k accounts and recalculation takes hours.',
  nonce: '33333333-3333-4333-8333-333333333333',
};

describe('openCaseByMessageSchema', () => {
  it('accepts a valid input and trims the title', () => {
    const parsed = openCaseByMessageSchema.parse({ ...VALID, title: '  Sharing rules  ' });
    expect(parsed.title).toBe('Sharing rules');
  });

  it.each([
    ['a title under 6 characters', { title: 'Hi' }],
    ['a title over 120 characters', { title: 'x'.repeat(121) }],
    ['a raw message over 20000 characters', { message: 'x'.repeat(20001) }],
    ['an unknown key', { extra: 1 }],
  ])('rejects %s', (_label, overrides) => {
    expect(openCaseByMessageSchema.safeParse({ ...VALID, ...overrides }).success).toBe(false);
  });
});

describe('validateOpenCaseFields', () => {
  it('returns no errors for valid fields', () => {
    expect(validateOpenCaseFields({ title: VALID.title, message: VALID.message }, 'Anil')).toEqual(
      {}
    );
  });

  it('measures the trimmed title (6) and message (20) in plain characters', () => {
    expect(validateOpenCaseFields({ title: '  abc  ', message: ' '.repeat(30) }, 'Anil')).toEqual({
      title: 'Add a short line about what you need help with.',
      message: 'Add a little more for Anil. A couple of sentences is plenty.',
    });
    expect(validateOpenCaseFields({ title: 'abcdef', message: 'x'.repeat(20) }, 'Anil')).toEqual(
      {}
    );
  });

  it('flags a message over the plain-text maximum', () => {
    const errors = validateOpenCaseFields(
      { title: VALID.title, message: 'x'.repeat(OPEN_CASE_MESSAGE_MAX + 1) },
      'Anil'
    );
    expect(errors.message).toBe(`Keep your message under ${OPEN_CASE_MESSAGE_MAX} characters.`);
  });
});

describe('OPEN_CASE_FAILURE_COPY', () => {
  it('has copy for every failure code', () => {
    expect(Object.keys(OPEN_CASE_FAILURE_COPY).sort()).toEqual([
      'cannot_message_self',
      'company_selection_required',
      'expert_unavailable',
      'failed',
      'impersonation_refused',
      'invalid_request',
      'no_company',
      'onboarding_required',
      'rate_limited',
    ]);
  });
});
