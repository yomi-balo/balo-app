import { z } from 'zod';
import { BILLING_COUNTRIES } from '@/lib/billing/tax-id-labels';

const BILLING_COUNTRY_CODES: ReadonlySet<string> = new Set(
  BILLING_COUNTRIES.map((country) => country.code)
);

/**
 * BAL-712 — a company's country: an uppercase ISO alpha-2 code that is on the billing capture
 * list (`BILLING_COUNTRIES`), so the company and billing countries always share one vocabulary.
 * Shape-only validation is not enough: `ZZ` matches `^[A-Z]{2}$` but is not a market we serve.
 */
export const companyCountryCodeSchema = z
  .string()
  .trim()
  .toUpperCase()
  .refine((code) => BILLING_COUNTRY_CODES.has(code), "Choose your company's country");

/**
 * The country to preselect at onboarding from the browser's IANA time zone: `Australia/*` →
 * `AU`; any other zone (or none) → `null`, leaving the required field empty. A time zone is a
 * hint, not a location, so only the home market is guessed.
 */
export function defaultCountryFromTimeZone(tz: string | undefined): string | null {
  return tz?.startsWith('Australia/') ? 'AU' : null;
}
