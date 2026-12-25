import { describe, it, expect } from 'vitest';
import { effectiveDeliveredToAustralia } from './effective-delivered-to-australia';

describe('effectiveDeliveredToAustralia', () => {
  it.each([
    { request: false, company: false, deliveredToAustralia: false, source: 'none' },
    { request: true, company: false, deliveredToAustralia: true, source: 'request' },
    { request: false, company: true, deliveredToAustralia: true, source: 'company' },
    { request: true, company: true, deliveredToAustralia: true, source: 'request' },
  ])(
    'request=$request company=$company → $deliveredToAustralia ($source)',
    ({ request, company, deliveredToAustralia, source }) => {
      expect(effectiveDeliveredToAustralia({ request, company })).toEqual({
        deliveredToAustralia,
        source,
      });
    }
  );
});
