import { describe, it, expect } from 'vitest';
import type { ProposalReviewDoc } from '@/components/balo/project-request/proposal/proposal-review-types';
import { buildContactEmailSummary } from './email-summary';

function makeDoc(overrides: Partial<ProposalReviewDoc> = {}): ProposalReviewDoc {
  return {
    id: 'p-1',
    relationshipId: 'r-1',
    version: 1,
    status: 'submitted',
    pricingMethod: 'fixed',
    priceCents: 7_800_000,
    currency: 'AUD',
    timeframeWeeks: 6,
    depositCents: null,
    rateCents: null,
    cadence: null,
    milestones: [],
    installments: [],
    ...overrides,
  } as unknown as ProposalReviewDoc;
}

describe('buildContactEmailSummary', () => {
  it('uses the doc price (the grossed-up client figure) for a fixed proposal', () => {
    const summary = buildContactEmailSummary(makeDoc());
    expect(summary.total).toBe('A$78,000, fixed price');
  });

  it('never reads the admin pricing breakdown', () => {
    const doc = makeDoc({
      adminPricing: {
        baloFeeBps: 2500,
        expertPriceCents: 6_240_000,
        clientPriceCents: 7_800_000,
        marginCents: 1_560_000,
        expertDepositCents: null,
        clientDepositCents: null,
        expertRateCents: null,
        clientRateCents: null,
      },
    });
    const text = JSON.stringify(buildContactEmailSummary(doc));
    expect(text).not.toContain('62,400');
    expect(text).not.toContain('15,600');
    expect(text).not.toMatch(/margin|payout|fee/i);
  });

  it('marks a time and materials total as an estimate', () => {
    const summary = buildContactEmailSummary(makeDoc({ pricingMethod: 'tm' }));
    expect(summary.total).toBe('A$78,000 est., time & materials');
  });

  it('builds the timeline from weeks and deliverables, singularising a count of one', () => {
    const doc = makeDoc({
      timeframeWeeks: 1,
      milestones: [{ id: 'm1' }] as unknown as ProposalReviewDoc['milestones'],
    });
    expect(buildContactEmailSummary(doc).timeline).toBe('About 1 week, 1 deliverable');
  });

  it('pluralises weeks and deliverables', () => {
    const doc = makeDoc({
      timeframeWeeks: 8,
      milestones: [{ id: 'm1' }, { id: 'm2' }] as unknown as ProposalReviewDoc['milestones'],
    });
    expect(buildContactEmailSummary(doc).timeline).toBe('About 8 weeks, 2 deliverables');
  });

  it('drops the empty part of the timeline', () => {
    expect(buildContactEmailSummary(makeDoc({ timeframeWeeks: null })).timeline).toBe(
      'To be confirmed'
    );
    const onlyMilestones = makeDoc({
      timeframeWeeks: null,
      milestones: [{ id: 'm1' }] as unknown as ProposalReviewDoc['milestones'],
    });
    expect(buildContactEmailSummary(onlyMilestones).timeline).toBe('1 deliverable');
  });

  it('lists every fixed-price installment, lower-cased', () => {
    const doc = makeDoc({
      installments: [
        { id: 'i1', label: 'Upfront', pct: 30 },
        { id: 'i2', label: ' On Completion ', pct: 70 },
      ],
    });
    expect(buildContactEmailSummary(doc).payment).toBe('30% upfront, 70% on completion');
  });

  it('says due in full when a fixed proposal has no installments', () => {
    expect(buildContactEmailSummary(makeDoc()).payment).toBe('Due in full');
  });

  it('reuses the summary box wording for time and materials payment', () => {
    const doc = makeDoc({ pricingMethod: 'tm', depositCents: 100, rateCents: 200 });
    expect(buildContactEmailSummary(doc).payment).toBe('Deposit + rate');
  });

  it('clamps an over-long installment list to the payload limit', () => {
    const doc = makeDoc({
      installments: Array.from({ length: 40 }, (_, n) => ({
        id: `i${n}`,
        label: 'A fairly long installment label',
        pct: 2,
      })),
    });
    const { payment } = buildContactEmailSummary(doc);
    expect(payment.length).toBeLessThanOrEqual(200);
    expect(payment.endsWith('…')).toBe(true);
  });
});
