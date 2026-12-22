import { describe, expect, it } from 'vitest';
import { planAccounts } from '../accounts/plan-accounts';
import type { LandedRecord } from '../contract';
import {
  buildReport,
  customerRefsOf,
  type CustomerBalance,
  type OpenInvoice,
} from '../stripe-balance';
import { planOpeningBalances, type OpeningBalancePlan } from './plan-opening-balances';

const DAY = new Date(Date.UTC(2022, 0, 1));
const EXCLUDED_EMAIL = 'tester@excluded.test';

function user(id: string, company: string, email = `${id}@acme.test`): LandedRecord {
  return {
    bubbleId: id,
    createdDate: DAY,
    modifiedDate: null,
    payload: { authentication: { email: { email } }, Company: company, 'Name: First': 'Ada' },
  };
}

function company(id: string): LandedRecord {
  return { bubbleId: id, createdDate: DAY, modifiedDate: null, payload: { Name: `Co ${id}` } };
}

function customer(
  id: string,
  balance: number,
  over: Partial<CustomerBalance> = {}
): CustomerBalance {
  return {
    id,
    balance,
    currency: 'aud',
    invoiceCreditBalance: null,
    ...over,
  };
}

function invoice(customerId: string, currency = 'aud'): OpenInvoice {
  return { customer: customerId, currency, amountDue: 300, amountRemaining: 300 };
}

interface Scenario {
  customers: CustomerBalance[];
  invoices?: OpenInvoice[];
  /** [bubble company id, caption value] */
  captions: [string, string | null][];
  /** Bubble company ids whose users are real; others get no user. */
  withMember?: string[];
  excludedMember?: string[];
  landed?: string[];
}

function plan(s: Scenario): OpeningBalancePlan {
  const users = [
    ...(s.withMember ?? []).map((id) => user(`u-${id}`, id)),
    ...(s.excludedMember ?? []).map((id) => user(`x-${id}`, id, EXCLUDED_EMAIL)),
  ];
  const companyIds = s.captions.map(([id]) => id);
  const accounts = planAccounts({
    users,
    companies: companyIds.map(company),
    excludedEmails: new Set([EXCLUDED_EMAIL]),
  });
  const landed = s.landed ?? s.withMember ?? [];
  return planOpeningBalances({
    report: buildReport({ mode: 'live', customers: s.customers, invoices: s.invoices ?? [] }),
    refs: customerRefsOf(s.captions.map(([bubbleId, value]) => ({ bubbleId, value }))),
    accountExceptions: accounts.exceptions,
    idMap: new Map(landed.map((id) => [id, `balo-${id}`])),
  });
}

describe('planOpeningBalances', () => {
  it('loads a credit as a positive amount for the one landed company, matching a trimmed id', () => {
    const result = plan({
      customers: [customer('cus_1', -500)],
      captions: [['c1', ' cus_1 ']],
      withMember: ['c1'],
    });
    expect(result.loads).toEqual([
      { bubbleCompanyId: 'c1', companyId: 'balo-c1', amountMinor: 500 },
    ]);
    expect(result.totalMinor).toBe(500);
    expect(result.loaded).toEqual({ customers: 1, companies: 1, byCurrency: { aud: 500 } });
  });

  it('refuses a matched customer whose only credit is not an AUD balance row', () => {
    const result = plan({
      customers: [customer('cus_1', 0, { currency: null, invoiceCreditBalance: { aud: 500 } })],
      captions: [['c1', 'cus_1']],
      withMember: ['c1'],
    });
    expect(result.refused.unreadable_balance).toMatchObject({ customers: 1, companies: 1 });
    expect(result.loads).toEqual([]);
  });

  it('does not call an unmatched customer unreadable', () => {
    const result = plan({
      customers: [customer('cus_1', 0, { currency: null, invoiceCreditBalance: { aud: 500 } })],
      captions: [],
    });
    expect(result.refused.unreadable_balance.customers).toBe(0);
    expect(result.leftBehind.no_company.customers).toBe(1);
  });

  it('puts every customer with a balance in a bucket', () => {
    const result = plan({
      customers: [
        customer('cus_1', -500),
        customer('cus_2', -100),
        customer('cus_3', 40),
        customer('cus_4', 0, { currency: null, invoiceCreditBalance: { aud: 70 } }),
        customer('cus_5', -60, { currency: 'usd' }),
        customer('cus_6', -30),
        customer('cus_7', -20),
      ],
      captions: [
        ['c1', 'cus_1'],
        ['c2', 'cus_2'],
        ['c3', 'cus_3'],
        ['c4', 'cus_4'],
        ['c5', 'cus_5'],
        ['c6', 'cus_6'],
        ['c7', 'cus_6'],
      ],
      withMember: ['c1', 'c3', 'c4', 'c5', 'c6', 'c7'],
    });
    const buckets = [
      result.loaded,
      ...Object.values(result.leftBehind),
      ...Object.values(result.refused),
    ];
    // cus_1 loads; cus_2 has no member; cus_3 owes; cus_4 unreadable; cus_5 non-AUD;
    // cus_6 is shared; cus_7 has no company.
    expect(result.loaded.customers).toBe(1);
    expect(result.leftBehind.no_member.customers).toBe(1);
    expect(result.leftBehind.no_company.customers).toBe(1);
    expect(result.refused.owes.customers).toBe(1);
    expect(result.refused.unreadable_balance.customers).toBe(1);
    expect(result.refused.non_aud.customers).toBe(1);
    expect(result.refused.shared_customer.customers).toBe(1);
    expect(buckets.reduce((sum, b) => sum + b.customers, 0)).toBe(7);
  });

  describe('left behind', () => {
    it('no_company: no landed company points at the customer', () => {
      const result = plan({ customers: [customer('cus_9', -700)], captions: [] });
      expect(result.leftBehind.no_company).toEqual({
        customers: 1,
        companies: 0,
        byCurrency: { aud: 700 },
      });
      expect(result.loads).toEqual([]);
    });

    it('excluded: every user of the company is excluded', () => {
      const result = plan({
        customers: [customer('cus_1', -100)],
        captions: [['c1', 'cus_1']],
        excludedMember: ['c1'],
      });
      expect(result.leftBehind.excluded.customers).toBe(1);
      expect(result.leftBehind.excluded.companies).toBe(1);
      expect(result.loads).toEqual([]);
    });

    it('no_member: the company has no user', () => {
      const result = plan({ customers: [customer('cus_1', -100)], captions: [['c1', 'cus_1']] });
      expect(result.leftBehind.no_member.customers).toBe(1);
    });

    it('not_loaded: a real company that is not in id_map', () => {
      const result = plan({
        customers: [customer('cus_1', -100)],
        captions: [['c1', 'cus_1']],
        withMember: ['c1'],
        landed: [],
      });
      expect(result.leftBehind.not_loaded.customers).toBe(1);
      expect(result.leftBehind.not_loaded.byCurrency).toEqual({ aud: 100 });
    });

    it('excluded outranks no_member for one customer named by both', () => {
      const result = plan({
        customers: [customer('cus_1', -100)],
        captions: [
          ['c1', 'cus_1'],
          ['c2', 'cus_1'],
        ],
        excludedMember: ['c1'],
      });
      expect(result.leftBehind.excluded.customers).toBe(1);
      expect(result.leftBehind.no_member.customers).toBe(0);
    });

    it('counts a customer once, under the first reason in order, with all its companies', () => {
      const result = plan({
        customers: [customer('cus_1', -100)],
        captions: [
          ['c1', 'cus_1'],
          ['c2', 'cus_1'],
        ],
        withMember: ['c2'],
        landed: [],
      });
      expect(result.leftBehind.no_member).toEqual({
        customers: 1,
        companies: 2,
        byCurrency: { aud: 100 },
      });
      expect(result.leftBehind.not_loaded.customers).toBe(0);
    });
  });

  describe('refusals', () => {
    it('owes: a matched customer that owes money, loadable or not', () => {
      const loadable = plan({
        customers: [customer('cus_1', 400)],
        captions: [['c1', 'cus_1']],
        withMember: ['c1'],
      });
      expect(loadable.refused.owes).toEqual({
        customers: 1,
        companies: 1,
        byCurrency: { aud: -400 },
      });
      expect(loadable.loads).toEqual([]);

      const notLoadable = plan({
        customers: [customer('cus_1', 400)],
        captions: [['c1', 'cus_1']],
      });
      expect(notLoadable.refused.owes.customers).toBe(1);
      expect(notLoadable.leftBehind.no_member.customers).toBe(1);
    });

    it('owes does not apply to a customer no company points at', () => {
      const result = plan({ customers: [customer('cus_1', 400)], captions: [] });
      expect(result.refused.owes.customers).toBe(0);
    });

    it('open_invoice: any open invoice refuses, even for an unmatched customer', () => {
      const result = plan({
        customers: [customer('cus_1', -500)],
        invoices: [invoice('cus_other'), invoice('cus_other')],
        captions: [['c1', 'cus_1']],
        withMember: ['c1'],
      });
      expect(result.refused.open_invoice.customers).toBe(1);
      expect(result.openInvoices).toEqual({ count: 2, remainingByCurrency: { aud: 600 } });
      expect(result.loads).toHaveLength(1);
    });

    it('open_invoice: a matched customer with an invoice is not loaded', () => {
      const result = plan({
        customers: [customer('cus_1', -500)],
        invoices: [invoice('cus_1')],
        captions: [['c1', 'cus_1']],
        withMember: ['c1'],
      });
      expect(result.refused.open_invoice).toMatchObject({ customers: 1, byCurrency: { aud: 500 } });
      expect(result.loads).toEqual([]);
    });

    it.each([
      ['a non-AUD balance row', [customer('cus_1', -500, { currency: 'usd' })], []],
      [
        'a non-AUD invoice_credit_balance row',
        [customer('cus_1', -500, { invoiceCreditBalance: { aud: 500, usd: 200 } })],
        [],
      ],
      ['a non-AUD open invoice', [customer('cus_1', -500)], [invoice('cus_1', 'usd')]],
    ])('non_aud: %s', (_name, customers, invoices) => {
      const result = plan({
        customers,
        invoices,
        captions: [['c1', 'cus_1']],
        withMember: ['c1'],
      });
      expect(result.refused.non_aud.customers).toBe(1);
      expect(result.loads).toEqual([]);
    });

    it('non_aud: counts a matched customer that is not loadable', () => {
      const result = plan({
        customers: [customer('cus_1', -500, { currency: 'usd' })],
        captions: [['c1', 'cus_1']],
      });
      expect(result.refused.non_aud.customers).toBe(1);
    });

    it('non_aud: an unmatched customer does not refuse', () => {
      const result = plan({
        customers: [customer('cus_1', -500, { currency: 'usd' })],
        captions: [],
      });
      expect(result.refused.non_aud.customers).toBe(0);
    });

    it('shared_customer: two loadable companies refuse, with a count and an amount and no id', () => {
      const result = plan({
        customers: [customer('cus_1', -900)],
        captions: [
          ['c1', 'cus_1'],
          ['c2', 'cus_1'],
        ],
        withMember: ['c1', 'c2'],
      });
      expect(result.refused.shared_customer.customers).toBe(1);
      expect(result.sharedCustomers).toEqual([{ companies: 2, amountMinor: 900 }]);
      expect(result.loads).toEqual([]);
    });

    it('shared_customer: one loadable and one excluded company loads once', () => {
      const result = plan({
        customers: [customer('cus_1', -900)],
        captions: [
          ['c1', 'cus_1'],
          ['c2', 'cus_1'],
        ],
        withMember: ['c1'],
        excludedMember: ['c2'],
      });
      expect(result.refused.shared_customer.customers).toBe(0);
      expect(result.loads).toEqual([
        { bubbleCompanyId: 'c1', companyId: 'balo-c1', amountMinor: 900 },
      ]);
    });

    it('counts a customer in every reason it meets and never loads it', () => {
      const result = plan({
        customers: [customer('cus_1', 400, { currency: 'usd' })],
        invoices: [invoice('cus_1')],
        captions: [['c1', 'cus_1']],
        withMember: ['c1'],
      });
      expect(result.refused.owes.customers).toBe(1);
      expect(result.refused.non_aud.customers).toBe(1);
      expect(result.refused.open_invoice.customers).toBe(1);
      expect(result.loads).toEqual([]);
    });
  });

  it('counts balance mismatches without refusing', () => {
    const result = plan({
      customers: [customer('cus_1', -500, { invoiceCreditBalance: { aud: 300 } })],
      captions: [['c1', 'cus_1']],
      withMember: ['c1'],
    });
    expect(result.balanceMismatches).toBe(1);
    expect(result.loads).toHaveLength(1);
  });

  it('sums the total across loads', () => {
    const result = plan({
      customers: [customer('cus_1', -500), customer('cus_2', -250)],
      captions: [
        ['c1', 'cus_1'],
        ['c2', 'cus_2'],
      ],
      withMember: ['c1', 'c2'],
    });
    expect(result.totalMinor).toBe(750);
    expect(result.loaded.byCurrency).toEqual({ aud: 750 });
  });
});
