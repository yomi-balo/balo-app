import { describe, it, expect } from 'vitest';
import {
  changesRequestedLineOf,
  contactNameOf,
  firstWordOf,
  formatClockTime,
  formatDayMonth,
  formatDomainList,
  noDomainMessageOf,
  ownerReferenceOf,
  readyLineOf,
  sentStatusOf,
} from './send-to-client-status';

const SENT = {
  sentAtIso: '2026-12-10T09:00:00.000Z',
  recipientEmail: 'dana@northwind.example',
  pdfAttached: true,
  openedAtIso: null,
  expiresAtIso: '2027-01-09T09:00:00.000Z',
};

const NOW = new Date('2026-12-12T09:00:00.000Z');

describe('contactNameOf', () => {
  it('returns the trimmed first name', () => {
    expect(contactNameOf('  Dana ', 'The contact')).toBe('Dana');
  });

  it('falls back when the invite was staged without a first name', () => {
    expect(contactNameOf('   ', 'The contact')).toBe('The contact');
  });
});

describe('formatDayMonth / formatClockTime', () => {
  it('formats the day and month', () => {
    expect(formatDayMonth(new Date(2026, 11, 10))).toBe('10 December');
  });

  it.each([
    [new Date(2026, 11, 10, 14, 14), '2:14 pm'],
    [new Date(2026, 11, 10, 0, 5), '12:05 am'],
    [new Date(2026, 11, 10, 12, 0), '12:00 pm'],
    [new Date(2026, 11, 10, 9, 30), '9:30 am'],
  ])('formats %s as %s', (date, expected) => {
    expect(formatClockTime(date)).toBe(expected);
  });
});

describe('sentStatusOf — expired link', () => {
  const EXPIRED = { ...SENT, expiresAtIso: '2026-12-11T09:00:00.000Z' };

  it('says the link expired unopened, promises no reminder and points to Resend', () => {
    const status = sentStatusOf(EXPIRED, 'Dana', NOW, 'you');
    expect(status.pill).toEqual({ label: 'Expired', tone: 'warning' });
    expect(status.line).toBe(
      'Sent to dana@northwind.example on 10 December. The link expired before Dana opened it on Balo. Resend to send a fresh link.'
    );
    expect(status.line).not.toContain('reminds you');
  });

  it('keeps the on-Balo open in the history when it was opened before expiring', () => {
    const status = sentStatusOf(
      { ...EXPIRED, openedAtIso: '2026-12-10T12:00:00.000Z' },
      'Dana',
      NOW,
      'you'
    );
    expect(status.pill.label).toBe('Expired');
    expect(status.line).toContain('Dana opened it on Balo on 10 December at');
    expect(status.line).toContain('The link has since expired. Resend to send a fresh link.');
  });

  it('is not expired at one millisecond before the expiry', () => {
    const status = sentStatusOf(
      { ...SENT, expiresAtIso: '2026-12-12T09:00:00.001Z' },
      'Dana',
      NOW,
      'you'
    );
    expect(status.pill.label).toBe('Sent');
  });
});

describe('sentStatusOf', () => {
  it('reads Sent, not opened on Balo, with the PDF note and the 3-day reminder', () => {
    const status = sentStatusOf(SENT, 'Dana', NOW, 'you');
    expect(status.pill).toEqual({ label: 'Sent', tone: 'info' });
    expect(status.line).toBe(
      'Sent to dana@northwind.example on 10 December. Not opened on Balo yet. Dana may have read the attached PDF. If it stays unopened for 3 days, Balo reminds you.'
    );
  });

  it('drops the PDF sentence when no PDF went out', () => {
    const status = sentStatusOf({ ...SENT, pdfAttached: false }, 'Dana', NOW, 'you');
    expect(status.line).not.toContain('attached PDF');
    expect(status.line).toContain('Not opened on Balo yet.');
  });

  it('reads Opened with "today at" when the open was today', () => {
    const opened = new Date(NOW);
    opened.setHours(14, 14, 0, 0);
    const status = sentStatusOf({ ...SENT, openedAtIso: opened.toISOString() }, 'Dana', NOW, 'you');
    expect(status.pill).toEqual({ label: 'Opened', tone: 'success' });
    expect(status.line).toBe(
      'Sent to dana@northwind.example on 10 December. Dana opened it on Balo today at 2:14 pm.'
    );
  });

  it('dates the open once the day has passed', () => {
    const opened = new Date(2026, 11, 11, 8, 5);
    const status = sentStatusOf({ ...SENT, openedAtIso: opened.toISOString() }, 'Dana', NOW, 'you');
    expect(status.line).toContain('Dana opened it on Balo on 11 December at 8:05 am.');
  });

  it('names the contact generically when there is no first name', () => {
    expect(sentStatusOf({ ...SENT, pdfAttached: true }, '', NOW, 'you').line).toContain(
      'The contact may have read'
    );
  });

  it.each([
    ['not opened', SENT],
    ['opened', { ...SENT, openedAtIso: '2026-12-11T01:00:00.000Z' }],
  ])('never claims the email was opened (%s)', (_label, sent) => {
    const { line } = sentStatusOf(sent, 'Dana', NOW, 'you');
    expect(line).not.toMatch(/opened (the|your) email/i);
    for (const match of line.matchAll(/opened it/gi)) {
      expect(line.slice(match.index)).toMatch(/^opened it on Balo/i);
    }
  });
});

describe('sentStatusOf — reminder audience', () => {
  it('says "you" to the owner and the owner\'s first name to anyone else', () => {
    expect(sentStatusOf(SENT, 'Dana', NOW, 'you').line).toContain('Balo reminds you.');
    const other = sentStatusOf(SENT, 'Dana', NOW, 'Alex').line;
    expect(other).toContain('Balo reminds Alex.');
    expect(other).not.toContain('reminds you');
  });
});

describe('sentStatusOf — before mount (no clock)', () => {
  it('carries no date, time or expiry test, so the server and first client pass match', () => {
    const status = sentStatusOf(SENT, 'Dana', null, 'you');
    expect(status.pill).toEqual({ label: 'Sent', tone: 'info' });
    expect(status.line).toBe('Sent to dana@northwind.example. Not opened on Balo yet.');
    expect(status.line).not.toMatch(/\d/);
  });

  it('keeps Opened without a date, and never reads Expired without a clock', () => {
    const opened = sentStatusOf(
      {
        ...SENT,
        openedAtIso: '2026-12-11T01:00:00.000Z',
        expiresAtIso: '2020-01-01T00:00:00.000Z',
      },
      'Dana',
      null,
      'you'
    );
    expect(opened.pill).toEqual({ label: 'Opened', tone: 'success' });
    expect(opened.line).toBe('Sent to dana@northwind.example. Dana opened it on Balo.');
  });
});

describe('ownerReferenceOf', () => {
  const owner = { name: 'Alex Rivera', firstName: 'Alex' };

  it('is "you" for the owner, the first name for another viewer', () => {
    expect(ownerReferenceOf({ viewerIsOwner: true, owner })).toBe('you');
    expect(ownerReferenceOf({ viewerIsOwner: false, owner })).toBe('Alex');
  });

  it('falls back when the owner is gone', () => {
    expect(ownerReferenceOf({ viewerIsOwner: false, owner: null })).toBe('the Balo owner');
  });
});

describe('formatDomainList / noDomainMessageOf', () => {
  it.each([
    [[], ''],
    [['northwind.example'], 'northwind.example'],
    [['a.example', 'b.example'], 'a.example or b.example'],
    [['a.example', 'b.example', 'c.example'], 'a.example, b.example or c.example'],
  ])('formats %j as %j', (domains, expected) => {
    expect(formatDomainList(domains)).toBe(expected);
  });

  it('words the no-domain block with the company and the contact', () => {
    expect(
      noDomainMessageOf({
        companyName: 'Northwind Industrial',
        contact: { firstName: 'Dana', lastName: 'Cole', email: 'dana@gmail.example' },
      })
    ).toBe(
      "Northwind Industrial was set up with a personal address, so Dana couldn't join it. Set the client up with their work address before sending."
    );
  });
});

describe('readyLineOf / firstWordOf', () => {
  it('appends Ready to send to the total line', () => {
    expect(readyLineOf({ totalLine: 'A$78,000 · Fixed price' })).toBe(
      'A$78,000 · Fixed price · Ready to send'
    );
  });

  it('takes the first word of a display name', () => {
    expect(firstWordOf('Priya Nair')).toBe('Priya');
    expect(firstWordOf('  Priya ')).toBe('Priya');
  });
});

describe('changesRequestedLineOf', () => {
  const CHANGES = {
    requesterName: 'Luke',
    requestedByViewer: false,
    section: 'pricing' as const,
    askedAtIso: new Date(2026, 11, 12, 11, 5).toISOString(),
    nextVersion: 3,
  };

  it('names the requester and says today with a clock time', () => {
    expect(changesRequestedLineOf(CHANGES, 'Priya', new Date(2026, 11, 12, 15, 0))).toBe(
      'Luke asked Priya to revise the pricing today at 11:05 am. Balo tells you when version 3 is in.'
    );
  });

  it('says You when the viewer asked, and dates an earlier day', () => {
    expect(
      changesRequestedLineOf(
        { ...CHANGES, requestedByViewer: true, section: 'payment_terms' },
        'Priya',
        new Date(2026, 11, 14, 9, 0)
      )
    ).toBe(
      'You asked Priya to revise the payment schedule on 12 December at 11:05 am. Balo tells you when version 3 is in.'
    );
  });

  it('gives the untimed form before the browser clock is known', () => {
    expect(changesRequestedLineOf(CHANGES, 'Priya', null)).toBe(
      'Luke asked Priya to revise the pricing. Balo tells you when version 3 is in.'
    );
  });
});
