import { describe, expect, it } from 'vitest';
import { CALL_NOW_COPY, START_FAILURE_COPY } from './call-now-copy';

describe('CALL_NOW_COPY', () => {
  it('names the callee in the quiet lines and the confirm title', () => {
    expect(CALL_NOW_COPY.busy('Sandy')).toBe('Sandy is in another call');
    expect(CALL_NOW_COPY.lateNight('Sandy', '3:10 am')).toBe(
      'It’s 3:10 am for Sandy — book a time instead'
    );
    expect(CALL_NOW_COPY.confirmTitle('Sandy')).toBe('Call Sandy now?');
    expect(CALL_NOW_COPY.entryAriaLabel('Sandy')).toBe('Call Sandy now');
  });

  it('words the client confirm and calling body without saying how the callee is reached', () => {
    expect(CALL_NOW_COPY.clientOnline('Sandy')).toBe(
      'You’ll wait in the call room while we contact Sandy.'
    );
    expect(CALL_NOW_COPY.mayNotBeFree('Sandy')).toBe('Sandy may not be free right now.');
    expect(CALL_NOW_COPY.callingClient('Sandy')).toBe(
      'Stay on this page. The call opens here when Sandy answers.'
    );
  });

  it('words the ended-call bodies for both callers', () => {
    expect(CALL_NOW_COPY.noAnswerClient('Sandy')).toBe(
      'Sandy has been contacted and usually replies within 2 hours.'
    );
    expect(CALL_NOW_COPY.declinedClient('Sandy')).toBe('Sandy usually replies within 2 hours.');
    expect(CALL_NOW_COPY.noAnswerExpert('Northwind')).toBe('Northwind will see that you called.');
    expect(CALL_NOW_COPY.declinedExpert).toBe('');
    expect(CALL_NOW_COPY.stoppedToast).toBe('Call stopped.');
  });

  it('⚠ no client-facing string says nothing was charged or how the callee is reached', () => {
    const clientKeys = [
      'clientOnline',
      'mayNotBeFree',
      'callingClient',
      'noAnswerClient',
      'declinedClient',
      'answerEndedToast',
    ] as const;
    for (const key of clientKeys) {
      const text = CALL_NOW_COPY[key]('Sandy');
      expect(text).not.toMatch(/nothing (is|was) (counted or )?charged/i);
      expect(text).not.toMatch(/texted|let .* know/);
    }
    for (const text of [CALL_NOW_COPY.stoppedToast, CALL_NOW_COPY.ringLostToast]) {
      expect(text).not.toMatch(/nothing (is|was) (counted or )?charged/i);
    }
    expect(CALL_NOW_COPY.answerEndedAfterTopUpToast('Sandy')).toContain('nothing was charged');
  });

  it('carries money only in the client terms and the funding body', () => {
    const moneyFree = [
      CALL_NOW_COPY.expertConfirm('Northwind'),
      CALL_NOW_COPY.callingExpert('Northwind'),
      CALL_NOW_COPY.noAnswerExpert('Northwind'),
      CALL_NOW_COPY.rowNote,
      CALL_NOW_COPY.rowNoteMoved('4:00 pm'),
    ];
    for (const line of moneyFree) {
      expect(line).not.toMatch(/A\$|\/min/);
    }
    expect(CALL_NOW_COPY.clientTerms('A$4.20/min · 15-minute minimum')).toContain('A$4.20/min');
  });

  it('prices from the starting rate with the minimum, and the 10-minute rate-limit window', () => {
    expect(CALL_NOW_COPY.rateLine('A$4.20')).toBe('From A$4.20/min · 15-minute minimum');
    expect(START_FAILURE_COPY.rate_limited).toContain('10 minutes');
  });

  it('keeps the presence badge, the way back and the wait notice in the copy module', () => {
    expect(CALL_NOW_COPY.online).toBe('Online');
    expect(CALL_NOW_COPY.back).toBe('Back');
    expect(CALL_NOW_COPY.waitConnectTitle).toBe('Waiting for the call to connect');
    expect(CALL_NOW_COPY.waitConnectBody).toContain('opens here as soon as it connects');
  });

  it('does not promise a declined call will be seen, and carries no money', () => {
    for (const body of [CALL_NOW_COPY.declinedClient('Sandy'), CALL_NOW_COPY.declinedExpert]) {
      expect(body).not.toContain('will see that you called');
      expect(body).not.toMatch(/A\$|\/min/);
    }
  });

  it('states the ring countdown from the seconds it is given', () => {
    expect(CALL_NOW_COPY.ringRemaining(30)).toBe('We’ll keep trying for 30 more seconds.');
  });

  it('never offers a Cancel', () => {
    const rendered = Object.values(CALL_NOW_COPY).map((value) =>
      typeof value === 'function' ? (value as (...args: never[]) => string)('x' as never) : value
    );
    const strings = JSON.stringify([...rendered, ...Object.values(START_FAILURE_COPY)]);
    expect(strings.toLowerCase()).not.toContain('cancel');
  });
});

describe('START_FAILURE_COPY', () => {
  it('has a sentence for every failure code', () => {
    expect(Object.keys(START_FAILURE_COPY).sort((a, b) => a.localeCompare(b))).toEqual([
      'failed',
      'funding_unavailable',
      'in_place_not_eligible',
      'rate_limited',
      'session_expired',
      'unavailable',
      'venue_unavailable',
    ]);
    for (const sentence of Object.values(START_FAILURE_COPY)) {
      expect(sentence.length).toBeGreaterThan(0);
    }
  });
});
