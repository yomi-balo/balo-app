import { describe, expect, it } from 'vitest';

import {
  EU_COUNTRY_CODES,
  normalizeCountryCode,
  regionForCountry,
  routeBillingEntity,
} from './regions';

describe('regionForCountry', () => {
  it.each(['AU', 'au', ' au '])('maps %j to AU', (input) => {
    expect(regionForCountry(input)).toBe('AU');
  });

  it('has exactly 27 EU member states', () => {
    expect(EU_COUNTRY_CODES.size).toBe(27);
  });

  it.each(['IE', 'DE', 'fr', ' se '])('maps %j to EU', (input) => {
    expect(regionForCountry(input)).toBe('EU');
  });

  it.each(['GB', 'CH', 'NO', 'XK'])('maps %j to EUROPE_OTHER', (input) => {
    expect(regionForCountry(input)).toBe('EUROPE_OTHER');
  });

  it.each(['US', 'RU', 'TR', ' nz '])('falls the real country %j to ROW', (input) => {
    expect(regionForCountry(input)).toBe('ROW');
  });

  it.each(['', '   ', 'garbage', 'U', 'U1', '1A', 'A-'])(
    'returns null for the blank or non-alpha-2 input %j',
    (input) => {
      expect(regionForCountry(input)).toBeNull();
    }
  );
});

describe('normalizeCountryCode', () => {
  it('upper-cases and trims a two-letter code', () => {
    expect(normalizeCountryCode(' de ')).toBe('DE');
  });

  it.each(['', 'DEU', 'D', '12'])('returns null for %j', (input) => {
    expect(normalizeCountryCode(input)).toBeNull();
  });
});

describe('routeBillingEntity', () => {
  const routing = [
    { region: 'AU', billingEntityCode: 'AU' },
    { region: 'EU', billingEntityCode: 'IE' },
  ] as const;

  it('returns the entity routed for the client region', () => {
    expect(routeBillingEntity('DE', routing)).toBe('IE');
    expect(routeBillingEntity('au', routing)).toBe('AU');
  });

  it('fails closed with null when the region has no routing row', () => {
    expect(routeBillingEntity('US', routing)).toBeNull();
    expect(routeBillingEntity('US', [])).toBeNull();
  });

  it('fails closed with null for a blank or malformed country, even with a ROW routing row', () => {
    const withRow = [...routing, { region: 'ROW', billingEntityCode: 'AU' }] as const;
    expect(routeBillingEntity('', withRow)).toBeNull();
    expect(routeBillingEntity('garbage', withRow)).toBeNull();
  });
});
