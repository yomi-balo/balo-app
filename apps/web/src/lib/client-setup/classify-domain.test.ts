import { describe, it, expect } from 'vitest';
import { classifyDomainOwner, classifyEmailDomain, lookupHrefFor } from './classify-domain';

describe('classifyEmailDomain', () => {
  it('returns the domain for a corporate address', () => {
    expect(classifyEmailDomain('dana@Acme.com')).toEqual({ domain: 'acme.com', personal: false });
  });

  it('flags freemail as personal', () => {
    expect(classifyEmailDomain('dana@gmail.com')).toEqual({ domain: 'gmail.com', personal: true });
  });

  it('returns null for an address with no usable domain', () => {
    expect(classifyEmailDomain('not-an-email')).toBeNull();
  });
});

describe('lookupHrefFor', () => {
  it('encodes the party name into the Lookup query', () => {
    expect(lookupHrefFor('Acme & Sons')).toBe('/admin/lookup?q=Acme%20%26%20Sons');
  });
});

describe('classifyDomainOwner', () => {
  const contact = { name: 'Dana Lee', setUpOnIso: '2026-12-01T00:00:00.000Z' };

  it('is new when nobody owns the domain', () => {
    expect(classifyDomainOwner('acme.com', undefined, null)).toEqual({
      state: 'new',
      domain: 'acme.com',
    });
  });

  it('is unclaimed for a company with no members, carrying the contact', () => {
    expect(
      classifyDomainOwner(
        'acme.com',
        {
          partyType: 'company',
          partyId: 'co-1',
          partyName: 'Acme',
          memberCount: 0,
          countryCode: null,
        },
        contact
      )
    ).toEqual({
      state: 'unclaimed',
      domain: 'acme.com',
      companyId: 'co-1',
      companyName: 'Acme',
      countryCode: null,
      contact,
    });
  });

  it('carries a country the unclaimed company already has', () => {
    expect(
      classifyDomainOwner(
        'acme.com',
        {
          partyType: 'company',
          partyId: 'co-1',
          partyName: 'Acme',
          memberCount: 0,
          countryCode: 'GB',
        },
        null
      )
    ).toMatchObject({ state: 'unclaimed', countryCode: 'GB' });
  });

  it('is on_balo for a company with members', () => {
    expect(
      classifyDomainOwner(
        'acme.com',
        {
          partyType: 'company',
          partyId: 'co-1',
          partyName: 'Acme',
          memberCount: 3,
          countryCode: null,
        },
        null
      )
    ).toEqual({
      state: 'on_balo',
      domain: 'acme.com',
      partyType: 'company',
      partyName: 'Acme',
      memberCount: 3,
      lookupHref: '/admin/lookup?q=Acme',
    });
  });

  it('is on_balo for ANY agency, even one with no members', () => {
    const check = classifyDomainOwner(
      'cloudpeak.com',
      {
        partyType: 'agency',
        partyId: 'ag-1',
        partyName: 'CloudPeak',
        memberCount: 0,
        countryCode: null,
      },
      null
    );
    expect(check.state).toBe('on_balo');
  });
});
