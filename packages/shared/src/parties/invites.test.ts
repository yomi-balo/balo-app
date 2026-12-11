import { describe, it, expect } from 'vitest';
import {
  PARTY_INVITE_MAX_PER_SEND,
  PARTY_INVITE_TTL_DAYS,
  checkInviteAddresses,
  inviteRefusalMessage,
  isInviteEmailAddress,
  maskInviteEmail,
  parseInviteAddresses,
  partyInviteExpiresAt,
  wholeDaysBetween,
  type CheckInviteAddressesInput,
} from './invites';

const DAY_MS = 86_400_000;
const DOMAINS = ['northwind.com'];

function input(overrides: Partial<CheckInviteAddressesInput> = {}): CheckInviteAddressesInput {
  return {
    emails: ['avery@northwind.com'],
    domains: DOMAINS,
    members: [],
    waitingEmails: [],
    ...overrides,
  };
}

describe('constants', () => {
  it('pins the TTL and the per-send cap', () => {
    expect(PARTY_INVITE_TTL_DAYS).toBe(30);
    expect(PARTY_INVITE_MAX_PER_SEND).toBe(20);
  });
});

describe('partyInviteExpiresAt', () => {
  it('is exactly 30 days after the send', () => {
    const from = new Date(Date.now() - 3 * DAY_MS);
    expect(partyInviteExpiresAt(from).getTime() - from.getTime()).toBe(30 * DAY_MS);
  });

  it('does not mutate its input', () => {
    const from = new Date();
    const before = from.getTime();
    partyInviteExpiresAt(from);
    expect(from.getTime()).toBe(before);
  });
});

describe('parseInviteAddresses', () => {
  it('splits on whitespace, commas and semicolons, lower-cases and de-duplicates', () => {
    expect(parseInviteAddresses('A@x.com, b@x.com;a@x.com\n  C@X.com  ')).toEqual([
      'a@x.com',
      'b@x.com',
      'c@x.com',
    ]);
  });

  it('returns an empty list for blank input', () => {
    expect(parseInviteAddresses(' ,; \n ')).toEqual([]);
  });
});

describe('checkInviteAddresses', () => {
  it('passes a clean list', () => {
    expect(checkInviteAddresses(input({ emails: ['a@northwind.com', 'b@northwind.com'] }))).toBe(
      null
    );
  });

  it('refuses an empty list', () => {
    expect(checkInviteAddresses(input({ emails: [] }))).toEqual({
      reason: 'empty',
      addresses: [],
    });
  });

  it('allows exactly 20 and refuses 21', () => {
    const make = (n: number): string[] =>
      Array.from({ length: n }, (_, i) => `u${String(i)}@northwind.com`);
    expect(checkInviteAddresses(input({ emails: make(20) }))).toBe(null);
    expect(checkInviteAddresses(input({ emails: make(21) }))?.reason).toBe('too_many');
  });

  it.each([
    'plainaddress',
    'a@b',
    'a@@northwind.com',
    '@northwind.com',
    'a b@northwind.com',
    'john..smith@northwind.com',
    'john.@northwind.com',
    '.john@northwind.com',
    'jo!e@northwind.com',
  ])('refuses %s as malformed', (bad) => {
    expect(checkInviteAddresses(input({ emails: [bad] }))).toEqual({
      reason: 'malformed',
      addresses: [bad],
    });
  });

  it('refuses a domain that is not one of the team domains', () => {
    expect(
      checkInviteAddresses(input({ emails: ['a@northwind.com', 'b@gmail.com', 'c@other.org'] }))
    ).toEqual({ reason: 'outside_domain', addresses: ['b@gmail.com', 'c@other.org'] });
  });

  it('matches domains and members case-insensitively', () => {
    expect(
      checkInviteAddresses(
        input({
          emails: ['AVERY@Northwind.COM'],
          domains: ['Northwind.com'],
          members: [{ email: 'Avery@northwind.com', name: 'Avery Stone' }],
        })
      )
    ).toEqual({
      reason: 'already_member',
      addresses: ['avery@northwind.com'],
      memberName: 'Avery Stone',
    });
  });

  it('refuses an address that already has an invite waiting', () => {
    expect(
      checkInviteAddresses(
        input({ emails: ['Avery@northwind.com'], waitingEmails: ['AVERY@northwind.com'] })
      )
    ).toEqual({ reason: 'already_invited', addresses: ['avery@northwind.com'] });
  });

  it('reports reasons in the documented order', () => {
    const base = {
      domains: DOMAINS,
      members: [{ email: 'm@northwind.com', name: 'Mo' }],
      waitingEmails: ['w@northwind.com'],
    };
    expect(
      checkInviteAddresses({
        ...base,
        emails: ['bad', 'x@gmail.com', 'm@northwind.com', 'w@northwind.com'],
      })?.reason
    ).toBe('malformed');
    expect(
      checkInviteAddresses({
        ...base,
        emails: ['x@gmail.com', 'm@northwind.com', 'w@northwind.com'],
      })?.reason
    ).toBe('outside_domain');
    expect(
      checkInviteAddresses({ ...base, emails: ['m@northwind.com', 'w@northwind.com'] })?.reason
    ).toBe('already_member');
    expect(checkInviteAddresses({ ...base, emails: ['w@northwind.com'] })?.reason).toBe(
      'already_invited'
    );
  });

  it('checks the cap before the shape of any address', () => {
    const emails = Array.from({ length: 21 }, () => 'bad');
    expect(checkInviteAddresses(input({ emails }))?.reason).toBe('too_many');
  });
});

describe('inviteRefusalMessage', () => {
  it('words empty and too_many', () => {
    expect(inviteRefusalMessage({ reason: 'empty', addresses: [] }, DOMAINS)).toBe(
      'Enter an email address.'
    );
    expect(inviteRefusalMessage({ reason: 'too_many', addresses: ['a'] }, DOMAINS)).toBe(
      'Send up to 20 addresses at a time.'
    );
  });

  it.each([
    'john..smith@northwind.com',
    'john.@northwind.com',
    '.john@northwind.com',
    'jo!e@northwind.com',
  ])('refuses %s as malformed and names it in the message', (bad) => {
    const refusal = checkInviteAddresses(input({ emails: [bad] }));
    expect(refusal).toEqual({ reason: 'malformed', addresses: [bad] });
    expect(inviteRefusalMessage(refusal ?? { reason: 'empty', addresses: [] }, DOMAINS)).toBe(
      `${bad} is not a full email address.`
    );
  });

  it('names the malformed address', () => {
    expect(inviteRefusalMessage({ reason: 'malformed', addresses: ['nope'] }, DOMAINS)).toBe(
      'nope is not a full email address.'
    );
  });

  it('names the outside addresses and the allowed domains, singular and plural', () => {
    expect(
      inviteRefusalMessage({ reason: 'outside_domain', addresses: ['a@gmail.com'] }, DOMAINS)
    ).toBe(
      'Invites go to @northwind.com addresses. a@gmail.com is on another domain. If your team uses another domain, contact Balo support to add it.'
    );
    expect(
      inviteRefusalMessage(
        { reason: 'outside_domain', addresses: ['a@gmail.com', 'b@yahoo.com'] },
        ['northwind.com', 'northwind.io']
      )
    ).toBe(
      'Invites go to @northwind.com or @northwind.io addresses. a@gmail.com, b@yahoo.com are on another domain. If your team uses another domain, contact Balo support to add it.'
    );
  });

  it('names the member, falling back to the address', () => {
    expect(
      inviteRefusalMessage(
        { reason: 'already_member', addresses: ['a@northwind.com'], memberName: 'Avery Stone' },
        DOMAINS
      )
    ).toBe('Avery Stone is already on the team.');
    expect(
      inviteRefusalMessage({ reason: 'already_member', addresses: ['a@northwind.com'] }, DOMAINS)
    ).toBe('a@northwind.com is already on the team.');
  });

  it('names the address that already has an invite', () => {
    expect(
      inviteRefusalMessage({ reason: 'already_invited', addresses: ['a@northwind.com'] }, DOMAINS)
    ).toBe('a@northwind.com already has an invite waiting. Use Resend on its row.');
  });
});

describe('maskInviteEmail', () => {
  it('keeps the first character and the domain', () => {
    expect(maskInviteEmail('avery.stone@northwind.com')).toBe('a••••••@northwind.com');
  });

  it('masks entirely when there is no local part', () => {
    expect(maskInviteEmail('nonsense')).toBe('••••••');
  });
});

describe('wholeDaysBetween', () => {
  it('floors to whole days', () => {
    const from = new Date(Date.now() - (2 * DAY_MS + 23 * 3_600_000));
    expect(wholeDaysBetween(from, new Date())).toBe(2);
  });

  it('is zero within the first day and never negative', () => {
    const now = new Date();
    expect(wholeDaysBetween(new Date(now.getTime() - 3_600_000), now)).toBe(0);
    expect(wholeDaysBetween(new Date(now.getTime() + 5 * DAY_MS), now)).toBe(0);
  });
});

describe('isInviteEmailAddress', () => {
  it('accepts ordinary addresses and refuses one over 254 characters', () => {
    expect(isInviteEmailAddress('first.last+tag@sub.northwind.com')).toBe(true);
    expect(isInviteEmailAddress(`${'a'.repeat(250)}@b.co`)).toBe(false);
  });
});
