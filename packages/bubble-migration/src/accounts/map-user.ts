import { extractEmailDomain } from '@balo/shared/domains';
import { canonicalTimezone } from '@balo/shared/timezone';
import type { LandedRecord } from '../contract';
import { USER_CAPTIONS } from './captions';
import { mapOption } from './option-values';
import type { MappedUser } from './types';

const PHONE_PATTERN = /^\+\d{8,15}$/;

/** The built-in Data API field: `authentication.email.email`, which is not a snapshot caption. */
function readEmail(payload: Record<string, unknown>): string | null {
  const authentication = payload.authentication;
  if (typeof authentication !== 'object' || authentication === null) return null;
  const email = (authentication as { email?: unknown }).email;
  if (typeof email !== 'object' || email === null) return null;
  const raw = (email as { email?: unknown }).email;
  if (typeof raw !== 'string') return null;
  const lowered = raw.trim().toLowerCase();
  return extractEmailDomain(lowered) === null ? null : lowered;
}

function readText(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed === '' ? null : trimmed;
}

/** Maps one landed Bubble user per the BAL-682 mapping table; a missing or invalid email is an exception. */
export function mapUser(record: LandedRecord): MappedUser | { exception: 'user_no_email' } {
  const { payload } = record;
  const email = readEmail(payload);
  if (email === null) return { exception: 'user_no_email' };

  const rawPhone = readText(payload[USER_CAPTIONS.phone]);
  const phone = rawPhone !== null && PHONE_PATTERN.test(rawPhone) ? rawPhone : null;

  const rawTimezone = readText(payload[USER_CAPTIONS.timezone]);
  const timezone = rawTimezone === null ? null : canonicalTimezone(rawTimezone);

  const countryCode = readText(payload[USER_CAPTIONS.countryCode])?.toUpperCase() ?? null;
  const rawRole = readText(payload[USER_CAPTIONS.roleActive]);

  return {
    bubbleId: record.bubbleId,
    email,
    emailVerified: payload[USER_CAPTIONS.emailConfirmed] === true,
    firstName: readText(payload[USER_CAPTIONS.firstName]),
    lastName: readText(payload[USER_CAPTIONS.lastName]),
    phone,
    timezone,
    currency: mapOption('___currency', payload[USER_CAPTIONS.currency]) ?? null,
    countryCode,
    status: mapOption('___user_status', payload[USER_CAPTIONS.status]) ?? 'active',
    signupIntent: mapOption('___user_role', rawRole) ?? null,
    createdAt: record.createdDate,
    roleActive: rawRole,
    companyBubbleId: readText(payload[USER_CAPTIONS.company]),
    hasExpertProfile: readText(payload[USER_CAPTIONS.expertProfile]) !== null,
    phoneDropped: rawPhone !== null && phone === null,
    timezoneNulled: rawTimezone !== null && timezone === null,
  };
}
