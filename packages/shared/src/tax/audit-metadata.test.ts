import { describe, expect, it } from 'vitest';

import { billingConfigAuditMetadataSchema } from './audit-metadata';

describe('billingConfigAuditMetadataSchema', () => {
  it('accepts a rule update row', () => {
    const result = billingConfigAuditMetadataSchema.safeParse({
      before: { taxLabel: 'GST', rateBps: 1000, invoiceNote: null },
      after: { taxLabel: 'GST', rateBps: 1100, invoiceNote: 'Note' },
      reason: 'Rate change',
      billingEntityCode: 'AU',
      clientScope: 'domestic',
      taxIdCondition: 'any',
    });
    expect(result.success).toBe(true);
  });

  it('accepts a routing row and an activation row', () => {
    expect(
      billingConfigAuditMetadataSchema.safeParse({
        before: { billingEntityCode: 'AU' },
        after: { billingEntityCode: 'IE' },
        reason: 'Go live',
        billingEntityCode: 'IE',
        region: 'EU',
      }).success
    ).toBe(true);
    expect(
      billingConfigAuditMetadataSchema.safeParse({
        before: { status: 'inactive' },
        after: { status: 'active' },
        reason: 'Registered',
        billingEntityCode: 'IE',
      }).success
    ).toBe(true);
  });

  it.each([null, 'text', {}, { before: {}, after: {}, reason: 'x', billingEntityCode: 'XX' }])(
    'rejects malformed metadata %j',
    (value) => {
      expect(billingConfigAuditMetadataSchema.safeParse(value).success).toBe(false);
    }
  );
});
