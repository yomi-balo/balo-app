import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Proposal } from '@balo/db';

const { listByProposal, findCurrentByRelationship } = vi.hoisted(() => ({
  listByProposal: vi.fn(),
  findCurrentByRelationship: vi.fn(),
}));

vi.mock('@balo/db', () => ({
  proposalsRepository: { findCurrentByRelationship },
  proposalPaymentInstallmentsRepository: { listByProposal },
}));

import { loadKickoffUpfront, upfrontForProposal, upfrontTaxFor } from './kickoff-upfront';

function proposal(overrides: Partial<Proposal> = {}): Proposal {
  return {
    id: 'p1',
    pricingMethod: 'fixed',
    priceCents: 1_000_000,
    currency: 'aud',
    depositCents: null,
    baloFeeBps: 0,
    ...overrides,
  } as Proposal;
}

describe('upfrontTaxFor', () => {
  it('splits the upfront amount into amount, tax and total', () => {
    expect(upfrontTaxFor({ amountCents: 2_340_000, currency: 'aud' }, 1000)).toEqual({
      amountCents: 2_340_000,
      taxCents: 234_000,
      totalCents: 2_574_000,
      currency: 'aud',
    });
  });

  it('adds no tax at a zero rate', () => {
    expect(upfrontTaxFor({ amountCents: 2_340_000, currency: 'aud' }, 0)).toEqual({
      amountCents: 2_340_000,
      taxCents: 0,
      totalCents: 2_340_000,
      currency: 'aud',
    });
  });

  it('is null when nothing is due upfront', () => {
    expect(upfrontTaxFor(null, 1000)).toBeNull();
  });
});

describe('upfrontForProposal / loadKickoffUpfront', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('reads the first installment of a fixed proposal', async () => {
    listByProposal.mockResolvedValue([
      { id: 'i1', label: 'Upfront', pct: 30, position: 1 },
      { id: 'i2', label: 'On delivery', pct: 70, position: 2 },
    ]);
    const result = await upfrontForProposal(proposal());
    expect(result).toEqual({ amountCents: 300_000, currency: 'aud' });
  });

  it('is null when a T&M proposal has no deposit', async () => {
    const result = await upfrontForProposal(proposal({ pricingMethod: 'tm', depositCents: null }));
    expect(result).toBeNull();
    expect(listByProposal).not.toHaveBeenCalled();
  });

  it('is null when the relationship has no current proposal', async () => {
    findCurrentByRelationship.mockResolvedValue(undefined);
    expect(await loadKickoffUpfront('rel-1')).toBeNull();
  });

  it('resolves the current proposal of a relationship', async () => {
    findCurrentByRelationship.mockResolvedValue(
      proposal({ pricingMethod: 'tm', depositCents: 500_000 })
    );
    expect(await loadKickoffUpfront('rel-1')).toEqual({ amountCents: 500_000, currency: 'aud' });
  });
});
