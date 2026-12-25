import { describe, it, expect } from 'vitest';
import { render } from '@react-email/render';
import { CalendarDriftRevertedEmail } from './calendar-drift-reverted.js';
import { getEmailTemplate } from './index.js';

const BASE = 'https://app.balo.expert';
const START = '2026-12-23T00:00:00.000Z';

function clean(html: string): string {
  return html.replaceAll('<!-- -->', '').replaceAll('&amp;', '&').replaceAll('&#x27;', "'");
}

const props = (over: Record<string, unknown> = {}) => ({
  firstName: 'Dana',
  change: 'moved' as const,
  canProposeNewTime: true,
  scheduledStartIso: START,
  recipientTimezone: 'Australia/Melbourne',
  ctaUrl: `${BASE}/cases/c1`,
  baseUrl: BASE,
  ...over,
});

describe('CalendarDriftRevertedEmail (BAL-656)', () => {
  it('moved: names the booked time in the recipient zone and links to the call', async () => {
    const html = clean(await render(CalendarDriftRevertedEmail(props())));
    expect(html).toContain('Hi Dana,');
    expect(html).toContain('You moved this call in your calendar.');
    expect(html).toContain("It's still booked for 11:00 (Melbourne time), so we've put it back.");
    expect(html).toContain('propose a new time in Balo');
    expect(html).toContain('Open in Balo');
    expect(html).toContain(`${BASE}/cases/c1`);
  });

  it('a call that cannot be re-proposed points to the conversation or Balo', async () => {
    for (const change of ['moved', 'deleted'] as const) {
      const html = clean(
        await render(CalendarDriftRevertedEmail(props({ change, canProposeNewTime: false })))
      );
      expect(html).toContain(
        'To change it, get in touch through the conversation for this call or with Balo.'
      );
      expect(html).not.toContain('propose a new time');
    }
  });

  it('deleted: says it was removed and added back', async () => {
    const html = clean(await render(CalendarDriftRevertedEmail(props({ change: 'deleted' }))));
    expect(html).toContain('You removed this call from your calendar.');
    expect(html).toContain("so we've added it back.");
  });

  it('is gender-neutral, provider-free and not adversarial', async () => {
    for (const change of ['moved', 'deleted'] as const) {
      const html = await render(CalendarDriftRevertedEmail(props({ change })));
      expect(html).not.toMatch(/\b(he|she|his|her|him)\b/i);
      expect(html).not.toMatch(/google|microsoft|outlook|apiroc/i);
      expect(html).not.toMatch(/deadline|countdown|last chance|hurry|act now|urgent/i);
    }
  });
});

describe('getEmailTemplate — calendar-drift-reverted factory', () => {
  it('uses one subject carrying the call time for both variants', () => {
    for (const change of ['moved', 'deleted']) {
      const out = getEmailTemplate('calendar-drift-reverted', {
        recipientName: 'Dana',
        change,
        scheduledStartIso: START,
        recipientTimezone: 'Australia/Melbourne',
        managePath: '/cases/c1',
      });
      expect(out.subject).toBe('Your Balo call is still on for 11:00 (Melbourne time)');
    }
  });

  it('links the CTA to the manage path and picks the variant from the payload', async () => {
    const out = getEmailTemplate('calendar-drift-reverted', {
      recipientName: 'Dana',
      change: 'deleted',
      scheduledStartIso: START,
      managePath: '/engagements/e1',
    });
    const html = clean(await render(out.component));
    expect(html).toContain('You removed this call from your calendar.');
    expect(html).toContain('/engagements/e1');
  });
});
