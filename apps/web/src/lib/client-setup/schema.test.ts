import { describe, it, expect } from 'vitest';
import { clientSetupSchema } from './schema';

const VALID = {
  companyName: ' Acme ',
  contactFirstName: 'Dana',
  contactLastName: 'Lee',
  contactJobTitle: '',
  contactEmail: ' Dana@Acme.COM ',
  baloOwnerUserId: null,
};

describe('clientSetupSchema', () => {
  it('trims, lowercases the email and turns an empty job title into null', () => {
    expect(clientSetupSchema.parse(VALID)).toEqual({
      companyName: 'Acme',
      contactFirstName: 'Dana',
      contactLastName: 'Lee',
      contactJobTitle: null,
      contactEmail: 'dana@acme.com',
      baloOwnerUserId: null,
    });
  });

  it('keeps a job title and defaults the optional fields', () => {
    const parsed = clientSetupSchema.parse({
      companyName: 'Acme',
      contactFirstName: 'Dana',
      contactLastName: 'Lee',
      contactJobTitle: 'COO',
      contactEmail: 'dana@acme.com',
    });
    expect(parsed.contactJobTitle).toBe('COO');
    expect(parsed.baloOwnerUserId).toBeNull();
  });

  it.each([
    ['blank company', { companyName: '  ' }],
    ['blank first name', { contactFirstName: '' }],
    ['blank last name', { contactLastName: '' }],
    ['bad email', { contactEmail: 'nope' }],
    ['non-uuid owner', { baloOwnerUserId: 'abc' }],
    ['over-long company', { companyName: 'x'.repeat(121) }],
  ])('rejects %s', (_label, override) => {
    expect(clientSetupSchema.safeParse({ ...VALID, ...override }).success).toBe(false);
  });
});
