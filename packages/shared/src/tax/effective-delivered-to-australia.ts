/** Which flag made the effective value true; `none` when neither did. */
export type DeliveredToAustraliaSource = 'request' | 'company' | 'none';

/**
 * THE ONE place "delivered to a team in Australia" is computed (BAL-719, ADR-1066): the
 * request's flag OR the company's. With both on, `request` is named, as the more specific act.
 * The tax lock and the staff kickoff panel use it; client-facing previews never call it, so
 * they ignore both flags.
 */
export function effectiveDeliveredToAustralia(flags: { request: boolean; company: boolean }): {
  deliveredToAustralia: boolean;
  source: DeliveredToAustraliaSource;
} {
  if (flags.request) return { deliveredToAustralia: true, source: 'request' };
  if (flags.company) return { deliveredToAustralia: true, source: 'company' };
  return { deliveredToAustralia: false, source: 'none' };
}
