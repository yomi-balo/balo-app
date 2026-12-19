import { describe, it, expect } from 'vitest';
import {
  REQUEST_RISK_SIGNALS,
  REQUEST_RISK_SIGNAL_LABELS,
  detectRequestRiskSignals,
  type RequestRiskSignal,
} from './request-risk-signals';

function detect(descriptionHtml: string, title = 'Salesforce build'): RequestRiskSignal[] {
  return detectRequestRiskSignals({ title, descriptionHtml });
}

/** A brief about AI agents and prompts that must never trip a signal. */
const AGENTFORCE_BRIEF =
  '<p>We want to set up Agentforce. Write prompt templates in Prompt Builder, tune the system ' +
  'prompt and the agent instructions, so the assistant acts as an AI agent for our service ' +
  'team. Wire up the flow to the case object and rotate the crypto keys. Budget is $50,000, ' +
  'with go-live on version 1.2.3.4 of the release plan.</p>';

describe('detectRequestRiskSignals', () => {
  it('returns nothing for a clean request', () => {
    expect(detect('<p>We need a CPQ rebuild by Q3.</p>')).toEqual([]);
  });

  it('returns nothing for the Agentforce brief', () => {
    expect(detect(AGENTFORCE_BRIEF, 'Agentforce rollout')).toEqual([]);
  });

  it('flags an email address in the text', () => {
    expect(detect('<p>Reach me at dana@example.com please</p>')).toEqual(['contact_email']);
  });

  it('flags an email address in the title', () => {
    expect(detect('<p>Fine</p>', 'Ask dana@example.com')).toEqual(['contact_email']);
  });

  it('flags a mailto link whose visible text is innocent', () => {
    expect(detect('<p><a href="mailto:dana@example.com">our team</a></p>')).toEqual([
      'contact_email',
    ]);
  });

  it.each(['+61 412 345 678', '(02) 9876 5432', '0412-345-678', '1.800.555.0199'])(
    'flags the phone number %s',
    (phone) => {
      expect(detect(`<p>Call ${phone} anytime</p>`)).toEqual(['contact_phone']);
    }
  );

  it('does not flag short numbers, or numbers split by commas or letters', () => {
    expect(detect('<p>Budget 50,000 to 120,000 over 12 weeks, 2026</p>')).toEqual([]);
    expect(detect('<p>Phase 1234 then 5678 then 9</p>')).toEqual([]);
  });

  it('does not flag a run longer than a phone number', () => {
    expect(detect('<p>Reference 1234567890123456789</p>')).toEqual([]);
  });

  it('flags a shortened link, written out or as an href', () => {
    expect(detect('<p>See bit.ly/3abcde for the spec</p>')).toEqual(['link_shortened']);
    expect(detect('<p><a href="https://tinyurl.com/x1">spec</a></p>')).toEqual(['link_shortened']);
  });

  it('flags a shortener subdomain and ignores trailing punctuation', () => {
    expect(detect('<p>(see https://www.bit.ly/abc).</p>')).toEqual(['link_shortened']);
  });

  it('flags a link to a raw IPv4 address', () => {
    expect(detect('<p>Files at https://203.0.113.9/specs</p>')).toEqual(['link_ip']);
    expect(detect('<p>Files at 203.0.113.9/specs</p>')).toEqual(['link_ip']);
  });

  it('flags a link to a raw IPv6 address', () => {
    expect(detect('<p>Files at https://[2001:db8::1]/specs</p>')).toEqual(['link_ip']);
  });

  it('does not flag a bare dotted number, a version or an out-of-range octet', () => {
    expect(detect('<p>Upgrade to 1.2.3.4 then 10.2.3.4</p>')).toEqual([]);
    expect(detect('<p>Open https://999.1.1.1/x</p>')).toEqual([]);
    expect(detect('<p>Items 1/2/3</p>')).toEqual([]);
  });

  it('flags a link without https, but not an https one', () => {
    expect(detect('<p>Spec: http://example.org/spec</p>')).toEqual(['link_insecure']);
    expect(detect('<p>Spec: https://example.org/spec</p>')).toEqual([]);
  });

  it('reads the href, not the visible text, of an http link', () => {
    expect(detect('<p><a href="http://example.org/a?x=1&amp;y=2">the spec</a></p>')).toEqual([
      'link_insecure',
    ]);
  });

  it('does not flag a plain www link on its own', () => {
    expect(detect('<p>See www.example.org/spec</p>')).toEqual([]);
  });

  it.each([
    'Please pay by bank transfer',
    'Send the bank details first',
    'We can pay directly to save fees',
    'paid outside Balo is fine',
    'Payment in gift cards',
    'USDT only',
    'Western Union works',
  ])('flags off-platform payment wording: %s', (sentence) => {
    expect(detect(`<p>${sentence}</p>`)).toEqual(['payment_offplatform']);
  });

  it('returns several signals in vocabulary order', () => {
    expect(
      detect(
        '<p>Pay by bank transfer, email dana@example.com or see <a href="http://bit.ly/z">here</a></p>'
      )
    ).toEqual(['contact_email', 'link_shortened', 'link_insecure', 'payment_offplatform']);
  });

  it('skips an unparseable link candidate', () => {
    expect(detect('<p>Broken https:// link and http://</p>')).toEqual([]);
  });

  it('ignores an unterminated href', () => {
    expect(detect('<a href="https://example.org')).toEqual([]);
  });

  it('labels every signal', () => {
    for (const signal of REQUEST_RISK_SIGNALS) {
      expect(REQUEST_RISK_SIGNAL_LABELS[signal].length).toBeGreaterThan(0);
    }
  });
});
