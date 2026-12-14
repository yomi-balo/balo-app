/**
 * The reply promise shown wherever a client is invited to message an expert: the composer, the
 * booking card, the case nudge and the expert-facing email. One constant, so the promise never
 * reads differently on two surfaces.
 *
 * ⚠ `CASE_AWAITING_REPLY_AGE_EMPHASIS_MINUTES` (`../admin-alerts/constants`) is this window in
 * minutes. Change both together.
 */
export const REPLY_PROMISE_COPY = { replyWithin: 'within 2 hours' } as const;

/** "{First} usually replies within 2 hours". */
export function expertReplyLine(firstName: string): string {
  return `${firstName} usually replies ${REPLY_PROMISE_COPY.replyWithin}`;
}
