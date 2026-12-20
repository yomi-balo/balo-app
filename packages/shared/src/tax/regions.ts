import type { BillingEntityCode, BillingRegion } from './vocabulary';

/** The 27 EU member states (ISO 3166-1 alpha-2). */
export const EU_COUNTRY_CODES: ReadonlySet<string> = new Set([
  'AT',
  'BE',
  'BG',
  'HR',
  'CY',
  'CZ',
  'DK',
  'EE',
  'FI',
  'FR',
  'DE',
  'GR',
  'HU',
  'IE',
  'IT',
  'LV',
  'LT',
  'LU',
  'MT',
  'NL',
  'PL',
  'PT',
  'RO',
  'SK',
  'SI',
  'ES',
  'SE',
]);

/**
 * European countries outside the EU-27. Russia and Turkey are deliberately absent and fall to
 * `ROW`; Kosovo (`XK`) is included.
 */
export const EUROPE_OTHER_COUNTRY_CODES: ReadonlySet<string> = new Set([
  'AD',
  'AL',
  'BA',
  'BY',
  'CH',
  'FO',
  'GB',
  'GG',
  'GI',
  'IM',
  'IS',
  'JE',
  'LI',
  'MC',
  'MD',
  'ME',
  'MK',
  'NO',
  'RS',
  'SM',
  'UA',
  'VA',
  'XK',
]);

const ISO_ALPHA2 = /^[A-Z]{2}$/;

/**
 * Normalises a client country to an upper-case ISO 3166-1 alpha-2 shape, or `null` when the input
 * is blank or not two letters. A `null` must never be treated as a foreign client: the caller
 * fails closed.
 */
export function normalizeCountryCode(country: string): string | null {
  const code = country.trim().toUpperCase();
  return ISO_ALPHA2.test(code) ? code : null;
}

/**
 * Maps an ISO country code to its billing region. Blank or non-alpha-2 input yields `null`
 * (unknown); a well-formed code outside AU, the EU and wider Europe is `ROW`.
 */
export function regionForCountry(country: string): BillingRegion | null {
  const code = normalizeCountryCode(country);
  if (code === null) {
    return null;
  }
  if (code === 'AU') {
    return 'AU';
  }
  if (EU_COUNTRY_CODES.has(code)) {
    return 'EU';
  }
  if (EUROPE_OTHER_COUNTRY_CODES.has(code)) {
    return 'EUROPE_OTHER';
  }
  return 'ROW';
}

/**
 * The billing company a client's country routes to, or `null` when the country is unknown or the
 * region has no routing row (fail closed: the caller must not invent an entity).
 */
export function routeBillingEntity(
  country: string,
  routing: readonly { region: BillingRegion; billingEntityCode: BillingEntityCode }[]
): BillingEntityCode | null {
  const region = regionForCountry(country);
  if (region === null) {
    return null;
  }
  return routing.find((row) => row.region === region)?.billingEntityCode ?? null;
}
