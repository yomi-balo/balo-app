import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { BillingConfigSnapshot } from '@balo/db';

const { loadConfig } = vi.hoisted(() => ({ loadConfig: vi.fn() }));

vi.mock('@balo/db', () => ({ billingConfigRepository: { loadConfig } }));

import { taxService } from './tax-service';

const SNAPSHOT: BillingConfigSnapshot = {
  entities: [
    {
      id: 'e-au',
      code: 'AU',
      displayName: 'Balo AU',
      legalName: null,
      taxNumber: null,
      address: null,
      countryCode: 'AU',
      invoiceCurrency: 'AUD',
      status: 'active',
      activatedAt: new Date('2026-01-01T00:00:00Z'),
      activatedByUserId: null,
    },
  ],
  routing: [{ id: 'r-1', region: 'AU', billingEntityId: 'e-au', billingEntityCode: 'AU' }],
  rules: [
    {
      id: 'rule-1',
      billingEntityId: 'e-au',
      billingEntityCode: 'AU',
      clientScope: 'domestic',
      taxIdCondition: 'any',
      taxLabel: 'GST',
      rateBps: 1000,
      invoiceNote: null,
      enabled: true,
    },
  ],
};

describe('taxService.resolveForClient', () => {
  beforeEach(() => {
    loadConfig.mockReset();
  });

  it('loads the config once and returns the resolver output', async () => {
    loadConfig.mockResolvedValue(SNAPSHOT);

    const result = await taxService.resolveForClient({
      clientCountry: 'AU',
      taxIdState: 'missing',
      deliveredToAustralia: false,
    });

    expect(loadConfig).toHaveBeenCalledTimes(1);
    expect(result).toMatchObject({
      outcome: 'rule',
      billingEntityCode: 'AU',
      clientScope: 'domestic',
      ruleId: 'rule-1',
      label: 'GST',
      rateBps: 1000,
    });
  });

  it('returns a no_rule outcome when the client region has no route', async () => {
    loadConfig.mockResolvedValue({ ...SNAPSHOT, routing: [] });

    const result = await taxService.resolveForClient({
      clientCountry: 'AU',
      taxIdState: 'valid',
      deliveredToAustralia: false,
    });

    expect(result).toEqual({
      outcome: 'no_rule',
      billingEntityCode: null,
      clientScope: null,
      reason: 'no_route',
    });
  });

  it('propagates a repository error', async () => {
    loadConfig.mockRejectedValue(new Error('db down'));

    await expect(
      taxService.resolveForClient({
        clientCountry: 'AU',
        taxIdState: 'valid',
        deliveredToAustralia: false,
      })
    ).rejects.toThrow('db down');
  });
});
