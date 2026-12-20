import { describe, it, expect } from 'vitest';
import { companyCountryCodeSchema, defaultCountryFromTimeZone } from './company-country';

describe('companyCountryCodeSchema', () => {
  it('accepts a code on the billing list', () => {
    expect(companyCountryCodeSchema.parse('AU')).toBe('AU');
  });

  it('trims and uppercases before checking membership', () => {
    expect(companyCountryCodeSchema.parse('  gb ')).toBe('GB');
  });

  it.each(['', '  ', 'ZZ', 'AUS', 'A', '12'])(
    'rejects %j with the choose-a-country message',
    (value) => {
      const result = companyCountryCodeSchema.safeParse(value);
      expect(result.success).toBe(false);
      expect(result.error?.issues[0]?.message).toBe("Choose your company's country");
    }
  );

  it('rejects a non-string', () => {
    expect(companyCountryCodeSchema.safeParse(undefined).success).toBe(false);
  });
});

describe('defaultCountryFromTimeZone', () => {
  it.each(['Australia/Sydney', 'Australia/Perth', 'Australia/Lord_Howe'])('maps %s to AU', (tz) => {
    expect(defaultCountryFromTimeZone(tz)).toBe('AU');
  });

  it.each(['Europe/London', 'America/New_York', 'Pacific/Auckland', 'UTC', '', undefined])(
    'leaves %j empty',
    (tz) => {
      expect(defaultCountryFromTimeZone(tz)).toBeNull();
    }
  );
});
