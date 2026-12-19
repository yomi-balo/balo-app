import { describe, it, expect } from 'vitest';
import { RATE_LIMIT_BUCKETS } from '@balo/shared/rate-limit';
import { WEB_RATE_LIMIT_BUCKET_CONFIGS } from './buckets.js';

/**
 * Pins the bucket numbers (BAL-461) so a change to a limit is deliberate, and pins the
 * key-set/shape invariants the route depends on: a config for every shared bucket name, and no
 * two buckets sharing a Redis key prefix.
 */
describe('WEB_RATE_LIMIT_BUCKET_CONFIGS', () => {
  it('has exactly one config per bucket name in the shared tuple — no more, no fewer', () => {
    expect(Object.keys(WEB_RATE_LIMIT_BUCKET_CONFIGS).sort((a, b) => a.localeCompare(b))).toEqual(
      [...RATE_LIMIT_BUCKETS].sort((a, b) => a.localeCompare(b))
    );
  });

  it('every keyPrefix is ratelimit:web:<bucket>:user', () => {
    for (const bucket of RATE_LIMIT_BUCKETS) {
      expect(WEB_RATE_LIMIT_BUCKET_CONFIGS[bucket].keyPrefix).toBe(`ratelimit:web:${bucket}:user`);
    }
  });

  it('every keyPrefix is unique — no bucket collides with another', () => {
    const prefixes = RATE_LIMIT_BUCKETS.map(
      (bucket) => WEB_RATE_LIMIT_BUCKET_CONFIGS[bucket].keyPrefix
    );
    expect(new Set(prefixes).size).toBe(prefixes.length);
  });

  it('every bucket uses a 60-second window, except the contact, sign-in-code and daily case-message buckets', () => {
    for (const bucket of RATE_LIMIT_BUCKETS.filter(
      (name) =>
        !name.startsWith('contact-') &&
        !name.startsWith('sign-in-code-') &&
        name !== 'case-message-open'
    )) {
      expect(WEB_RATE_LIMIT_BUCKET_CONFIGS[bucket].windowSeconds).toBe(60);
    }
  });

  // Pinned so a limit change is deliberate, not accidental.
  it.each([
    ['meeting-chat-post', 30],
    ['meeting-chat-read', 60],
    ['meeting-reaction', 120],
    ['meeting-realtime-token', 30],
    ['typing-signal', 120],
    ['proposal-pdf', 30],
    ['contact-code-send-link', 5],
    ['contact-code-send-ip', 20],
    ['contact-code-verify-link', 5],
    ['contact-code-verify-ip', 20],
    ['contact-refresh-link', 3],
    ['contact-refresh-ip', 10],
    ['case-message-open', 10],
    ['sign-in-code-send-email', 5],
    ['sign-in-code-send-email-day', 20],
    ['sign-in-code-send-ip', 20],
    ['sign-in-code-verify-email', 5],
    ['sign-in-code-verify-email-day', 20],
    ['sign-in-code-verify-ip', 20],
    ['contact-message-ip', 10],
    ['contact-message-email', 5],
    ['contact-message-global', 200],
  ] as const)('%s allows %i requests per window', (bucket, maxRequests) => {
    expect(WEB_RATE_LIMIT_BUCKET_CONFIGS[bucket].maxRequests).toBe(maxRequests);
  });

  it.each([
    ['contact-code-send-link', 900],
    ['contact-code-send-ip', 900],
    ['contact-code-verify-link', 900],
    ['contact-code-verify-ip', 900],
    ['contact-refresh-link', 3600],
    ['contact-refresh-ip', 3600],
    ['case-message-open', 86_400],
    ['sign-in-code-send-email', 900],
    ['sign-in-code-send-email-day', 86_400],
    ['sign-in-code-send-ip', 900],
    ['sign-in-code-verify-email', 900],
    ['sign-in-code-verify-email-day', 86_400],
    ['sign-in-code-verify-ip', 900],
    ['contact-message-ip', 3600],
    ['contact-message-email', 3600],
    ['contact-message-global', 3600],
  ] as const)('%s counts over a %i-second window', (bucket, windowSeconds) => {
    expect(WEB_RATE_LIMIT_BUCKET_CONFIGS[bucket].windowSeconds).toBe(windowSeconds);
  });
});
