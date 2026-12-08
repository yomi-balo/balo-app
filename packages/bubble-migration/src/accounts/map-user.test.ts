import { describe, expect, it } from 'vitest';
import { ExtractError, type LandedRecord } from '../contract';
import { mapUser } from './map-user';
import type { MappedUser } from './types';

const CREATED = new Date('2022-03-04T05:06:07.000Z');

function user(payload: Record<string, unknown>, bubbleId = 'u1'): LandedRecord {
  return { bubbleId, createdDate: CREATED, modifiedDate: null, payload };
}

function withEmail(email: unknown, extra: Record<string, unknown> = {}): LandedRecord {
  return user({ authentication: { email: { email } }, ...extra });
}

function mapped(record: LandedRecord): MappedUser {
  const result = mapUser(record);
  if ('exception' in result) throw new Error('expected a mapped user');
  return result;
}

describe('mapUser', () => {
  it('maps every column of a full record', () => {
    expect(
      mapped(
        withEmail('  Dana.Smith@Example.COM ', {
          '⚙️ Email confirmed': true,
          'Name: First': ' Dana ',
          'Name: Last': ' Smith ',
          Phone: ' +61412345678 ',
          '⚙️ Timezone ID': 'Australia/Sydney',
          '💱 Currency': 'GBP',
          '⚙️ Country Code 2': ' au ',
          Status: 'invited',
          'Role: Active': 'client-admin',
          Company: 'c1',
          'Profile: Expert': 'e1',
        })
      )
    ).toEqual({
      bubbleId: 'u1',
      email: 'dana.smith@example.com',
      emailVerified: true,
      firstName: 'Dana',
      lastName: 'Smith',
      phone: '+61412345678',
      timezone: 'Australia/Sydney',
      currency: 'GBP',
      countryCode: 'AU',
      status: 'active',
      signupIntent: 'client',
      createdAt: CREATED,
      roleActive: 'client-admin',
      companyBubbleId: 'c1',
      hasExpertProfile: true,
      phoneDropped: false,
      timezoneNulled: false,
    });
  });

  it('defaults an empty record to nulls, active status and unconfirmed email', () => {
    expect(mapped(withEmail('a@example.com'))).toMatchObject({
      emailVerified: false,
      firstName: null,
      lastName: null,
      phone: null,
      timezone: null,
      currency: null,
      countryCode: null,
      status: 'active',
      signupIntent: null,
      roleActive: null,
      companyBubbleId: null,
      hasExpertProfile: false,
      phoneDropped: false,
      timezoneNulled: false,
    });
  });

  it.each([[undefined], [null], [''], ['not-an-email'], ['a@nodot'], [42]])(
    'reports user_no_email for the email %j',
    (email) => {
      expect(mapUser(withEmail(email))).toEqual({ exception: 'user_no_email' });
    }
  );

  it.each([
    {},
    { authentication: null },
    { authentication: { email: null } },
    { authentication: 'x' },
  ])('reports user_no_email when the nested email path is missing (%j)', (payload) => {
    expect(mapUser(user(payload))).toEqual({ exception: 'user_no_email' });
  });

  it.each([
    ['+61412345678', '+61412345678', false],
    ['+12345678', '+12345678', false],
    ['+123456789012345', '+123456789012345', false],
    ['+1234567', null, true],
    ['+1234567890123456', null, true],
    ['0412345678', null, true],
    ['+61 412 345 678', null, true],
    ['', null, false],
  ])('phone %j → %j (dropped %j)', (raw, phone, dropped) => {
    expect(mapped(withEmail('a@example.com', { Phone: raw }))).toMatchObject({
      phone,
      phoneDropped: dropped,
    });
  });

  it.each([
    ['Australia/Sydney', 'Australia/Sydney', false],
    ['US/Pacific', 'America/Los_Angeles', false],
    ['+05:30', null, true],
    ['Not/AZone', null, true],
    ['', null, false],
  ])('timezone %j → %j (nulled %j)', (raw, timezone, nulled) => {
    expect(mapped(withEmail('a@example.com', { '⚙️ Timezone ID': raw }))).toMatchObject({
      timezone,
      timezoneNulled: nulled,
    });
  });

  it.each([
    ['active', 'active'],
    ['invited', 'active'],
    [undefined, 'active'],
  ])('status %j → %s', (status, expected) => {
    expect(mapped(withEmail('a@example.com', { Status: status })).status).toBe(expected);
  });

  it.each([
    ['freelance-expert', 'expert'],
    ['agency-expert', 'expert'],
    ['agency-admin', 'expert'],
    ['client-admin', 'client'],
    ['client-staff', 'client'],
    ['admin', 'client'],
    [undefined, null],
  ])('role %j → signup intent %j', (role, intent) => {
    expect(mapped(withEmail('a@example.com', { 'Role: Active': role })).signupIntent).toBe(intent);
  });

  it('keeps an email-confirmed value of anything but true as false', () => {
    expect(mapped(withEmail('a@example.com', { '⚙️ Email confirmed': 'true' })).emailVerified).toBe(
      false
    );
  });

  it.each([
    ['Status', 'pending'],
    ['Role: Active', 'owner'],
    ['💱 Currency', 'JPY'],
  ])('throws an ExtractError on an unmapped %s value', (caption, value) => {
    expect(() => mapUser(withEmail('a@example.com', { [caption]: value }))).toThrow(ExtractError);
  });

  it('treats a blank country code and a blank Profile: Expert as absent', () => {
    expect(
      mapped(withEmail('a@example.com', { '⚙️ Country Code 2': '  ', 'Profile: Expert': ' ' }))
    ).toMatchObject({ countryCode: null, hasExpertProfile: false });
  });
});
