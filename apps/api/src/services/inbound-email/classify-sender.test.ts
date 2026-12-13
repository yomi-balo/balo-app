import { describe, expect, it } from 'vitest';
import { classifySender, type ClassifySenderInput } from './classify-sender.js';

const base: ClassifySenderInput = {
  sender: 'someone@elsewhere.org',
  contactEmail: 'dana@acme.com',
  isMember: false,
  companyDomains: ['acme.com'],
};

describe('classifySender', () => {
  it('classes the proposal contact as contact', () => {
    expect(classifySender({ ...base, sender: 'dana@acme.com' })).toBe('contact');
  });

  it('prefers contact over member and domain', () => {
    expect(classifySender({ ...base, sender: 'dana@acme.com', isMember: true })).toBe('contact');
  });

  it('prefers member over domain', () => {
    expect(classifySender({ ...base, sender: 'lee@acme.com', isMember: true })).toBe('member');
  });

  it('classes an address on a company domain as domain', () => {
    expect(classifySender({ ...base, sender: 'colleague@acme.com' })).toBe('domain');
  });

  it('classes everyone else as outside', () => {
    expect(classifySender(base)).toBe('outside');
  });

  it('classes a sender with no address or no domains as outside', () => {
    expect(classifySender({ ...base, sender: '' })).toBe('outside');
    expect(classifySender({ ...base, sender: 'colleague@acme.com', companyDomains: [] })).toBe(
      'outside'
    );
  });

  it('is case-insensitive on sender, contact and domains', () => {
    expect(classifySender({ ...base, sender: ' DANA@Acme.com ' })).toBe('contact');
    expect(
      classifySender({ ...base, contactEmail: 'Dana@ACME.com', sender: 'dana@acme.com' })
    ).toBe('contact');
    expect(classifySender({ ...base, sender: 'x@ACME.com', companyDomains: ['Acme.Com'] })).toBe(
      'domain'
    );
  });

  it('does not match a look-alike domain', () => {
    expect(classifySender({ ...base, sender: 'x@notacme.com' })).toBe('outside');
    expect(classifySender({ ...base, sender: 'x@acme.com.evil.io' })).toBe('outside');
  });

  it('classes every sender as outside when authentication failed, whatever the From address', () => {
    expect(classifySender({ ...base, sender: 'dana@acme.com', authenticationFailed: true })).toBe(
      'outside'
    );
    expect(
      classifySender({
        ...base,
        sender: 'lee@acme.com',
        isMember: true,
        authenticationFailed: true,
      })
    ).toBe('outside');
    expect(
      classifySender({ ...base, sender: 'colleague@acme.com', authenticationFailed: true })
    ).toBe('outside');
  });

  it('does not change the class when authentication did not fail', () => {
    expect(classifySender({ ...base, sender: 'dana@acme.com', authenticationFailed: false })).toBe(
      'contact'
    );
  });
});
