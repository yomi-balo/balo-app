import 'server-only';

import { createHash } from 'node:crypto';
import type { RateLimitBucket } from '@balo/shared/rate-limit';
import { checkMemoryLimit } from '@/lib/rate-limit/memory-window';
import { checkSharedRateLimit } from '@/lib/rate-limit/shared-counter';

/** One counter to spend: the bucket and who it counts. */
export interface ContactLimitCheck {
  bucket: RateLimitBucket;
  /** A UUID: a link id, or {@link contactSubjectId} of anything else (an address, a token hash). */
  subject: string;
}

/**
 * A UUID that stands for `value` in the shared counter, whose wire contract names a uuid. The same
 * value always maps to the same id, and the id reveals nothing of it. Carries the v4 version and
 * RFC 4122 variant bits so it passes a strict uuid parse.
 */
export function contactSubjectId(value: string): string {
  const hex = createHash('sha256').update(value).digest('hex');
  const variant = ((Number.parseInt(hex.charAt(16), 16) & 0x3) | 0x8).toString(16);
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-${variant}${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

/**
 * A per-instance floor under the code-send, code-verify and contact-form counters, at the same
 * limits as their shared buckets. The shared counter fails open, so without this a limiter outage would leave only
 * WorkOS bounding guesses at a six-digit code and nothing bounding emails sent to an address or messages posted to the public contact form.
 */
const MEMORY_FLOOR: Partial<Record<RateLimitBucket, { max: number; windowMs: number }>> = {
  'contact-code-verify-link': { max: 5, windowMs: 900_000 },
  'contact-code-verify-ip': { max: 20, windowMs: 900_000 },
  'sign-in-code-verify-email': { max: 5, windowMs: 900_000 },
  'sign-in-code-verify-email-day': { max: 20, windowMs: 86_400_000 },
  'sign-in-code-verify-ip': { max: 20, windowMs: 900_000 },
  'sign-in-code-send-email': { max: 5, windowMs: 900_000 },
  'sign-in-code-send-email-day': { max: 20, windowMs: 86_400_000 },
  'sign-in-code-send-ip': { max: 20, windowMs: 900_000 },
  'contact-message-ip': { max: 10, windowMs: 3_600_000 },
  'contact-message-email': { max: 5, windowMs: 3_600_000 },
  'contact-message-global': { max: 200, windowMs: 3_600_000 },
};

function memoryFloorRefuses(checks: readonly ContactLimitCheck[]): boolean {
  return checks
    .map(({ bucket, subject }) => {
      const floor = MEMORY_FLOOR[bucket];
      return floor === undefined || checkMemoryLimit(`${bucket}:${subject}`, floor);
    })
    .includes(false);
}

/**
 * Spend every counter in `checks` and report whether any refused. The shared Redis counter fails
 * OPEN: a limiter outage never blocks a contact. The code-send, code-verify and contact-form buckets also spend a
 * per-instance floor ({@link MEMORY_FLOOR}), which still refuses during an outage.
 */
export async function contactLimitExceeded(checks: readonly ContactLimitCheck[]): Promise<boolean> {
  const floorRefused = memoryFloorRefuses(checks);
  const verdicts = await Promise.all(
    checks.map(({ bucket, subject }) => checkSharedRateLimit(bucket, { id: subject }))
  );
  return floorRefused || verdicts.some((verdict) => !verdict.allowed);
}

/**
 * Spend `checks` in order and stop at the first refusal, so a refused request never spends a
 * later counter. The contact form uses this: an over-limit IP must not drain the form-wide or the
 * per-email allowance of other visitors. Same floor and fail-open behaviour as
 * {@link contactLimitExceeded}.
 */
export async function contactLimitExceededInOrder(
  checks: readonly ContactLimitCheck[]
): Promise<boolean> {
  return checks.reduce<Promise<boolean>>(
    async (refusedSoFar, check) => (await refusedSoFar) || contactLimitExceeded([check]),
    Promise.resolve(false)
  );
}
