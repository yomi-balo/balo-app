import { describe, expect, it } from 'vitest';
import { ExtractError } from './contract';
import { readSnapshot } from './meta';
import {
  CLIENT_COMPANY_TYPE,
  STRIPE_CUSTOMER_ID_CAPTION,
  buildReport,
  csvField,
  customerRefsOf,
  formatMajor,
  formatSummary,
  parseCustomer,
  parseOpenInvoice,
  renderFiles,
  type CustomerBalance,
  type OpenInvoice,
} from './stripe-balance';

function customer(over: Partial<CustomerBalance> & { id: string }): CustomerBalance {
  return { balance: 0, currency: 'aud', invoiceCreditBalance: null, ...over };
}

function invoice(over: Partial<OpenInvoice> = {}): OpenInvoice {
  return { customer: 'cus_1', currency: 'aud', amountDue: 1000, amountRemaining: 600, ...over };
}

describe('parseCustomer', () => {
  it('keeps only id, balance, currency and the credit map', () => {
    const parsed = parseCustomer(
      {
        id: 'cus_1',
        balance: -500,
        currency: 'AUD',
        name: 'SENTINEL_NAME',
        email: 'SENTINEL@x.test',
        description: 'SENTINEL_DESC',
        address: { line1: 'SENTINEL' },
        metadata: { k: 'SENTINEL' },
      },
      0
    );
    expect(parsed).toEqual({
      id: 'cus_1',
      balance: -500,
      currency: 'aud',
      invoiceCreditBalance: null,
    });
  });

  it('skips a deleted customer', () => {
    expect(parseCustomer({ id: 'cus_1', deleted: true }, 0)).toBeUndefined();
  });

  it('names the item path, not the customer, when a balance has no currency', () => {
    expect(() => parseCustomer({ id: 'cus_9', balance: 5, currency: null }, 3)).toThrow(
      'Stripe $.data[3] has a balance but no currency'
    );
    expect(() => parseCustomer({ id: 'cus_9', balance: 5, currency: null }, 3)).not.toThrow(
      /cus_9/
    );
  });

  it('lowercases the credit map keys and rejects a non-integer amount', () => {
    expect(
      parseCustomer({ id: 'c', balance: 0, invoice_credit_balance: { USD: 700 } }, 0)
        ?.invoiceCreditBalance
    ).toEqual({ usd: 700 });
    expect(() =>
      parseCustomer({ id: 'c', balance: 0, invoice_credit_balance: { usd: 1.5 } }, 0)
    ).toThrow(ExtractError);
  });

  it('rejects a customer without an id or with a bad balance', () => {
    expect(() => parseCustomer({ balance: 1 }, 0)).toThrow(ExtractError);
    expect(() => parseCustomer({ id: 'c', balance: 'x' }, 0)).toThrow(ExtractError);
  });
});

describe('parseOpenInvoice', () => {
  it('picks the numeric fields and lowercases the currency', () => {
    expect(
      parseOpenInvoice(
        {
          customer: 'cus_1',
          status: 'open',
          currency: 'AUD',
          amount_due: 5,
          amount_remaining: 3,
          customer_email: 'SENTINEL@x.test',
        },
        0
      )
    ).toEqual({ customer: 'cus_1', currency: 'aud', amountDue: 5, amountRemaining: 3 });
  });

  it('rejects a non-open invoice or a missing customer', () => {
    expect(() =>
      parseOpenInvoice(
        { customer: 'c', status: 'paid', currency: 'aud', amount_due: 1, amount_remaining: 1 },
        0
      )
    ).toThrow(ExtractError);
    expect(() =>
      parseOpenInvoice({ status: 'open', currency: 'aud', amount_due: 1, amount_remaining: 1 }, 0)
    ).toThrow(ExtractError);
  });
});

describe('buildReport', () => {
  it('writes a credit row for negative, an owed row for positive, and none for zero', () => {
    const report = buildReport({
      mode: 'live',
      customers: [
        customer({ id: 'cus_1', balance: -500 }),
        customer({ id: 'cus_2', balance: 300 }),
        customer({ id: 'cus_3' }),
      ],
      invoices: [],
    });
    expect(report.customersScanned).toBe(3);
    expect(report.balances.map((b) => [b.customerId, b.kind, b.balanceMinor, b.source])).toEqual([
      ['cus_1', 'credit', -500, 'balance'],
      ['cus_2', 'owed', 300, 'balance'],
    ]);
    expect(report.currencies[0]).toMatchObject({
      currency: 'aud',
      creditCustomers: 1,
      creditTotalMinor: 500,
      owedCustomers: 1,
      owedTotalMinor: 300,
    });
  });

  it('keeps currencies apart and renders jpy unscaled', () => {
    const report = buildReport({
      mode: 'live',
      customers: [
        customer({ id: 'cus_1', balance: -4505 }),
        customer({ id: 'cus_2', balance: -1500, currency: 'jpy' }),
        customer({ id: 'cus_3', balance: -200, currency: 'usd' }),
      ],
      invoices: [],
    });
    expect(report.currencies.map((c) => c.currency)).toEqual(['aud', 'jpy', 'usd']);
    const text = formatSummary(report, 'dir');
    expect(text).toContain('aud: credit 1 customers, 4505 minor (45.05)');
    expect(text).toContain('jpy: credit 1 customers, 1500 minor (1500)');
    expect(text).toContain('usd: credit 1 customers, 200 minor (2.00)');
  });

  it('aggregates open invoices per customer and currency', () => {
    const report = buildReport({
      mode: 'live',
      customers: [],
      invoices: [invoice(), invoice({ amountDue: 500, amountRemaining: 100 })],
    });
    expect(report.openInvoices).toEqual([
      {
        customerId: 'cus_1',
        currency: 'aud',
        openInvoices: 2,
        amountDueMinor: 1500,
        amountRemainingMinor: 700,
      },
    ]);
    expect(report.currencies[0]).toMatchObject({
      openInvoiceCustomers: 1,
      openRemainingMinor: 700,
    });
  });

  it('negates invoice_credit_balance so a positive credit becomes a negative credit row', () => {
    const report = buildReport({
      mode: 'live',
      customers: [customer({ id: 'cus_1', invoiceCreditBalance: { usd: 700 } })],
      invoices: [],
    });
    expect(report.balances).toEqual([
      {
        customerId: 'cus_1',
        currency: 'usd',
        balanceMinor: -700,
        kind: 'credit',
        source: 'invoice_credit_balance',
      },
    ]);
    expect(report.currencies[0]).toMatchObject({ currency: 'usd', creditTotalMinor: 700 });
  });

  it('does not emit the default currency twice and counts a mismatch', () => {
    const report = buildReport({
      mode: 'live',
      customers: [
        customer({ id: 'cus_1', balance: -500, invoiceCreditBalance: { aud: 500 } }),
        customer({ id: 'cus_2', balance: -500, invoiceCreditBalance: { aud: 900, usd: 0 } }),
        customer({ id: 'cus_3', balance: -100 }),
      ],
      invoices: [],
    });
    expect(report.balances.filter((b) => b.currency === 'aud')).toHaveLength(3);
    expect(report.balances.every((b) => b.source === 'balance')).toBe(true);
    expect(report.balanceMismatches).toHaveLength(1);
    expect(report.customersScanned).toBe(3);
    expect(formatSummary(report, 'dir')).toContain('\nbalance mismatches: 1\n');
  });

  it('counts a missing default-currency entry as a mismatch only when the map exists', () => {
    const withMap = buildReport({
      mode: 'live',
      customers: [customer({ id: 'cus_1', balance: -500, invoiceCreditBalance: { usd: 1 } })],
      invoices: [],
    });
    expect(withMap.balanceMismatches).toHaveLength(1);
    expect(withMap.balances.map((b) => [b.currency, b.balanceMinor])).toEqual([
      ['aud', -500],
      ['usd', -1],
    ]);
    const noMap = buildReport({
      mode: 'live',
      customers: [customer({ id: 'cus_1', balance: -500 })],
      invoices: [],
    });
    expect(noMap.balanceMismatches).toEqual([]);
  });

  it('records a mismatch row with raw and normalised figures and no balance row', () => {
    const report = buildReport({
      mode: 'live',
      customers: [customer({ id: 'cus_1', balance: 0, invoiceCreditBalance: { aud: 500 } })],
      invoices: [],
    });
    expect(report.balances).toEqual([]);
    expect(report.balanceMismatches).toEqual([
      {
        customerId: 'cus_1',
        currency: 'aud',
        balanceMinor: 0,
        invoiceCreditRawMinor: 500,
        invoiceCreditBalanceMinor: -500,
      },
    ]);
    const file = renderFiles(report, 'd').find((f) => f.name === 'balance-mismatches.csv');
    expect(file?.content).toBe(
      'customer_id,currency,balance_minor,invoice_credit_balance_raw_minor,invoice_credit_balance_normalised_minor\ncus_1,aud,0,500,-500\n'
    );
  });

  it('combines both sources for one customer in different currencies', () => {
    const report = buildReport({
      mode: 'live',
      customers: [customer({ id: 'cus_1', balance: 200, invoiceCreditBalance: { usd: 50 } })],
      invoices: [],
    });
    expect(report.balances.map((b) => [b.currency, b.balanceMinor, b.source])).toEqual([
      ['aud', 200, 'balance'],
      ['usd', -50, 'invoice_credit_balance'],
    ]);
  });
});

describe('join', () => {
  const customers = [
    customer({ id: 'cus_1', balance: -100 }),
    customer({ id: 'cus_2', balance: -200 }),
    customer({ id: 'cus_3', balance: 300 }),
    customer({ id: 'cus_zero' }),
    customer({ id: 'cus_zero2' }),
  ];

  function join(values: { bubbleId: string; value: string | null }[]) {
    const report = buildReport({
      mode: 'live',
      customers,
      invoices: [],
      join: { runId: 'run-1', values },
    });
    if (report.join === undefined) throw new Error('no join');
    return report.join;
  }

  it('classifies blank, unknown, duplicate and unreferenced entries', () => {
    const result = join([
      { bubbleId: 'b1', value: '  ' },
      { bubbleId: 'b2', value: null },
      { bubbleId: 'b3', value: ' cus_gone ' },
      { bubbleId: 'b4', value: 'cus_2' },
      { bubbleId: 'b5', value: 'cus_2' },
      { bubbleId: 'b6', value: 'cus_zero' },
    ]);
    expect(result.companiesWithoutCustomer).toEqual([
      { bubbleId: 'b1', stripeCustomerId: '', reason: 'no_customer_id' },
      { bubbleId: 'b2', stripeCustomerId: '', reason: 'no_customer_id' },
      { bubbleId: 'b3', stripeCustomerId: 'cus_gone', reason: 'not_in_stripe' },
    ]);
    expect(result.duplicateCustomerRefs).toBe(1);
    expect(result.duplicateRefs).toEqual([
      { stripeCustomerId: 'cus_2', bubbleId: 'b4' },
      { stripeCustomerId: 'cus_2', bubbleId: 'b5' },
    ]);
    expect(result.balancesWithoutCompany.map((b) => b.customerId)).toEqual(['cus_1', 'cus_3']);
  });

  it('treats a company on a zero-balance existing customer as in Stripe', () => {
    const result = join([{ bubbleId: 'b1', value: 'cus_zero2' }]);
    expect(result.companiesWithoutCustomer).toEqual([]);
  });

  it('summarises the join counts', () => {
    const report = buildReport({
      mode: 'live',
      customers,
      invoices: [],
      join: { runId: 'run-1', values: [{ bubbleId: 'b1', value: 'cus_gone' }] },
    });
    expect(formatSummary(report, 'dir')).toContain(
      'join landing run run-1: 3 customers (3 rows) with a balance but no company, 0 companies without customer id, 1 not in Stripe, 0 duplicate_customer_refs'
    );
  });
});

describe('formatMajor', () => {
  it.each([
    [-4505, 'aud', '-45.05'],
    [5, 'aud', '0.05'],
    [1500, 'jpy', '1500'],
    [1234, 'kwd', '1.234'],
  ])('%i %s -> %s', (minor, currency, expected) => {
    expect(formatMajor(minor, currency)).toBe(expected);
  });
});

describe('csvField', () => {
  it('quotes metacharacters, neutralises formulas and leaves numbers alone', () => {
    expect(csvField('a,b')).toBe('"a,b"');
    expect(csvField('say "hi"')).toBe('"say ""hi"""');
    expect(csvField('=cmd')).toBe("'=cmd");
    expect(csvField('\r=HYPERLINK(1)')).toBe('"\'\r=HYPERLINK(1)"');
    expect(csvField('cus_1')).toBe('cus_1');
    expect(csvField(-500)).toBe('-500');
  });
});

describe('renderFiles', () => {
  it('writes the three base files, plus two with a join, each CSV ending in a newline', () => {
    const base = buildReport({
      mode: 'test',
      customers: [customer({ id: 'c', balance: -1 })],
      invoices: [],
    });
    const files = renderFiles(base, 'd');
    expect(files.map((f) => f.name)).toEqual([
      'customer-balances.csv',
      'open-invoices.csv',
      'balance-mismatches.csv',
      'summary.txt',
    ]);
    expect(files[0]?.content).toBe(
      'customer_id,currency,balance_minor,kind,source\nc,aud,-1,credit,balance\n'
    );
    const joined = buildReport({
      mode: 'test',
      customers: [],
      invoices: [],
      join: { runId: 'r', values: [] },
    });
    expect(renderFiles(joined, 'd').map((f) => f.name)).toEqual([
      'customer-balances.csv',
      'open-invoices.csv',
      'balance-mismatches.csv',
      'summary.txt',
      'balances-without-company.csv',
      'duplicate-customer-refs.csv',
      'companies-without-customer.csv',
    ]);
  });
});

describe('caption', () => {
  it("equals the snapshot's display for the Stripe customer id field on the client company type", async () => {
    const snapshot = await readSnapshot();
    const field = snapshot.types[CLIENT_COMPANY_TYPE]?.fields.find(
      (f) => f.id === '___stripe__customer_id_text'
    );
    expect(field?.display).toBe(STRIPE_CUSTOMER_ID_CAPTION);
  });
});

describe('customerRefsOf', () => {
  it('trims the customer id and sets a blank or missing value aside', () => {
    expect(
      customerRefsOf([
        { bubbleId: 'b1', value: ' cus_1 ' },
        { bubbleId: 'b2', value: '   ' },
        { bubbleId: 'b3', value: null },
      ])
    ).toEqual({
      refs: [{ stripeCustomerId: 'cus_1', bubbleId: 'b1' }],
      withoutId: ['b2', 'b3'],
    });
  });
});
