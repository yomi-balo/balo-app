import { describe, expect, it } from 'vitest';
import { MAX_INBOUND_ITEMS, parseBrevoInboundPayload } from './payload.js';

const base = {
  MessageId: '<m1@mail.example>',
  From: { Name: 'Dana Lee', Address: 'Dana@Acme.com' },
  Recipients: ['r+abc@reply.balo.expert'],
  Subject: 'Re: Proposal',
  ExtractedMarkdownMessage: 'Looks good.',
  RawTextBody: 'Looks good.\n> quoted',
  SpamScore: 1.5,
};

function without(item: Record<string, unknown>, ...keys: string[]): Record<string, unknown> {
  return Object.fromEntries(Object.entries(item).filter(([key]) => !keys.includes(key)));
}

const NOW = new Date('2026-12-13T00:00:00Z');

function parse(item: Record<string, unknown>): ReturnType<typeof parseBrevoInboundPayload> {
  return parseBrevoInboundPayload({ items: [item] }, NOW);
}

describe('parseBrevoInboundPayload', () => {
  it('normalises a full item', () => {
    const result = parse({
      ...base,
      SentAtDate: 'Sat, 12 Dec 2026 23:58:00 +0000',
      To: [{ Name: 'Reply', Address: 'R+ABC@reply.balo.expert' }],
      Cc: ['Someone <cc@acme.com>'],
      Attachments: [
        { Name: 'a.pdf', ContentType: 'application/pdf', ContentLength: 12, DownloadToken: 'tok' },
      ],
      Headers: { 'Auto-Submitted': 'no', Received: ['a', 'b'] },
    });

    expect(result?.skipped).toBe(0);
    expect(result?.items).toEqual([
      {
        messageId: '<m1@mail.example>',
        fromAddress: 'dana@acme.com',
        fromName: 'Dana Lee',
        recipients: ['r+abc@reply.balo.expert', 'cc@acme.com'],
        subject: 'Re: Proposal',
        text: 'Looks good.',
        spamScore: 1.5,
        sentAt: new Date('2026-12-12T23:58:00Z'),
        attachments: [
          {
            name: 'a.pdf',
            contentType: 'application/pdf',
            contentLength: 12,
            downloadToken: 'tok',
          },
        ],
        headers: { 'Auto-Submitted': 'no', Received: ['a', 'b'] },
      },
    ]);
  });

  describe('SentAtDate', () => {
    it.each([
      ['an RFC 2822 date', 'Sat, 12 Dec 2026 23:58:00 +0000', '2026-12-12T23:58:00.000Z'],
      ['an offset date', 'Sun, 13 Dec 2026 10:58:00 +1100', '2026-12-12T23:58:00.000Z'],
      ['an ISO date', '2026-12-12T23:58:00Z', '2026-12-12T23:58:00.000Z'],
      [
        'a date 5 minutes ahead (within the allowed skew)',
        '2026-12-13T00:05:00Z',
        '2026-12-13T00:05:00.000Z',
      ],
    ])('reads %s', (_label, value, expected) => {
      expect(parse({ ...base, SentAtDate: value })?.items[0]?.sentAt?.toISOString()).toBe(expected);
    });

    it.each([
      ['missing', undefined],
      ['null', null],
      ['not a date', 'last Tuesday'],
      ['an empty string', ''],
      ['a number', 1_765_000_000_000],
      ['an object', { date: '2026-12-12' }],
      ['before the epoch', '1969-12-31T00:00:00Z'],
      ['more than 5 minutes in the future', '2026-12-13T00:05:01Z'],
      ['years in the future', '2031-01-01T00:00:00Z'],
    ])('is null when it is %s, and the item is still kept', (_label, value) => {
      const result = parse({ ...base, SentAtDate: value });

      expect(result?.skipped).toBe(0);
      expect(result?.items[0]?.sentAt).toBeNull();
    });
  });

  it('accepts Recipients as Mailbox objects', () => {
    const result = parse({
      ...base,
      Recipients: [{ Name: 'X', Address: 'r+abc@reply.balo.expert' }],
    });
    expect(result?.items[0]?.recipients).toEqual(['r+abc@reply.balo.expert']);
  });

  it('reads Spam.Score when SpamScore is absent', () => {
    const result = parse({ ...without(base, 'SpamScore'), Spam: { Score: 7.2 } });
    expect(result?.items[0]?.spamScore).toBe(7.2);
  });

  it('prefers the top-level SpamScore and accepts a numeric string', () => {
    expect(parse({ ...base, SpamScore: '3.3', Spam: { Score: 9 } })?.items[0]?.spamScore).toBe(3.3);
  });

  it('yields a null score when none is usable', () => {
    expect(parse(without(base, 'SpamScore'))?.items[0]?.spamScore).toBeNull();
    expect(parse({ ...base, SpamScore: 'high' })?.items[0]?.spamScore).toBeNull();
  });

  it('falls back to the raw text when the extracted message is empty', () => {
    const result = parse({ ...base, ExtractedMarkdownMessage: '  ' });
    expect(result?.items[0]?.text).toBe('Looks good.\n> quoted');
  });

  it('yields empty text when neither body is present', () => {
    expect(parse(without(base, 'ExtractedMarkdownMessage', 'RawTextBody'))?.items[0]?.text).toBe(
      ''
    );
  });

  it('tolerates a missing sender, subject, attachments and headers', () => {
    const result = parse({ MessageId: 'm', Recipients: [] });
    expect(result?.items[0]).toMatchObject({
      fromAddress: '',
      fromName: null,
      subject: null,
      attachments: [],
      headers: {},
      recipients: [],
    });
  });

  it('de-duplicates recipients across Recipients, To and Cc', () => {
    const result = parse({
      ...base,
      To: ['R+ABC@reply.balo.expert'],
      Cc: ['r+abc@reply.balo.expert'],
    });
    expect(result?.items[0]?.recipients).toEqual(['r+abc@reply.balo.expert']);
  });

  it('skips a malformed item and keeps the rest', () => {
    const result = parseBrevoInboundPayload({ items: [{ MessageId: '' }, base, 'nope'] });
    expect(result?.items).toHaveLength(1);
    expect(result?.skipped).toBe(2);
  });

  describe('lenient parsing', () => {
    it('drops a header whose value is null or not a string, keeping the rest', () => {
      const result = parse({
        ...base,
        Headers: {
          'Auto-Submitted': 'no',
          Received: ['a', 'b'],
          'X-Null': null,
          'X-Number': 7,
          'X-Mixed': ['a', 1],
          'X-Object': { a: 1 },
        },
      });

      expect(result?.skipped).toBe(0);
      expect(result?.items[0]?.headers).toEqual({ 'Auto-Submitted': 'no', Received: ['a', 'b'] });
    });

    it.each([
      ['a string', 'nope'],
      ['an array', ['a']],
      ['null', null],
    ])('treats Headers as empty when it is %s', (_label, headers) => {
      const result = parse({ ...base, Headers: headers });
      expect(result?.skipped).toBe(0);
      expect(result?.items[0]?.headers).toEqual({});
    });

    it('does not let a __proto__ header reach the prototype', () => {
      const result = parse({ ...base, Headers: JSON.parse('{"__proto__":["x"],"A":"b"}') });
      const headers = result?.items[0]?.headers;
      expect(Object.getPrototypeOf(headers)).toBe(Object.prototype);
      expect(headers).toHaveProperty('A', 'b');
    });

    it('drops a badly shaped attachment on its own and keeps the others', () => {
      const result = parse({
        ...base,
        Attachments: [
          { Name: 'ok.pdf', ContentType: 'application/pdf', ContentLength: 5, DownloadToken: 't' },
          'junk',
          { Name: 7 },
          { Name: 'also-ok.txt', ContentLength: 'abc' },
          { Name: 'last.txt', ContentType: 'text/plain', ContentLength: 1 },
        ],
      });

      expect(result?.skipped).toBe(0);
      expect(result?.items[0]?.attachments.map((attachment) => attachment.name)).toEqual([
        'ok.pdf',
        'last.txt',
      ]);
    });

    it('accepts a numeric-string ContentLength', () => {
      const result = parse({ ...base, Attachments: [{ Name: 'a', ContentLength: '2048' }] });
      expect(result?.items[0]?.attachments[0]?.contentLength).toBe(2048);
    });

    it('treats a non-array Attachments as none and defaults the missing fields', () => {
      expect(parse({ ...base, Attachments: 'nope' })?.items[0]?.attachments).toEqual([]);
      expect(parse({ ...base, Attachments: [{}] })?.items[0]?.attachments).toEqual([
        { name: '', contentType: '', contentLength: 0, downloadToken: null },
      ]);
    });

    it('still skips an item whose core field is invalid', () => {
      const result = parseBrevoInboundPayload({
        items: [
          { ...base, Headers: { 'X-Null': null } },
          { ...base, Recipients: 'not-a-list' },
          { ...base, From: 12 },
        ],
      });
      expect(result?.items).toHaveLength(1);
      expect(result?.skipped).toBe(2);
    });
  });

  it('strips unknown keys', () => {
    const result = parse({ ...base, Surprise: 'x' });
    expect(result?.items[0]).not.toHaveProperty('Surprise');
  });

  it.each([
    ['null body', null],
    ['no items key', {}],
    ['empty items', { items: [] }],
    ['items not an array', { items: 'x' }],
    ['too many items', { items: Array.from({ length: MAX_INBOUND_ITEMS + 1 }, () => base) }],
  ])('returns null for %s', (_label, body) => {
    expect(parseBrevoInboundPayload(body)).toBeNull();
  });
});
