import { describe, it, expect } from 'vitest';
import type { IssuedTaxDocumentReportRow } from '@balo/db';
import { buildGstSummaryCsv, csvTextCell, formatMinorDecimal } from './gst-summary-csv';

function row(overrides: Partial<IssuedTaxDocumentReportRow>): IssuedTaxDocumentReportRow {
  return {
    id: 'doc',
    kind: 'tax_invoice',
    number: 'AU-INV-000001',
    // 23:00 UTC on 30 Nov is 1 Dec in Sydney.
    issuedAt: new Date('2026-11-30T23:00:00.000Z'),
    companyName: 'Northwind Pty Ltd',
    originalNumber: null,
    amountExTaxMinor: 200_000,
    taxMinor: 20_000,
    totalMinor: 220_000,
    currency: 'AUD',
    taxLabel: 'GST',
    taxRateBps: 1000,
    ...overrides,
  };
}

describe('formatMinorDecimal', () => {
  it.each([
    [220_000, '2200.00'],
    [5, '0.05'],
    [0, '0.00'],
    [-11_000, '-110.00'],
    [-5, '-0.05'],
  ])('%i → %s', (minor, expected) => {
    expect(formatMinorDecimal(minor)).toBe(expected);
  });
});

describe('csvTextCell', () => {
  it('leaves plain text alone', () => {
    expect(csvTextCell('Northwind Pty Ltd')).toBe('Northwind Pty Ltd');
  });

  it('quotes commas, quotes and line breaks, doubling embedded quotes', () => {
    expect(csvTextCell('Smith, Jones & Co')).toBe('"Smith, Jones & Co"');
    expect(csvTextCell('The "Best" Co')).toBe('"The ""Best"" Co"');
    expect(csvTextCell('Two\nLines')).toBe('"Two\nLines"');
  });

  it.each(['=SUM(A1)', '+1', '-1', '@cmd', '\tx'])(
    'neutralises a leading formula character in %j',
    (value) => {
      expect(csvTextCell(value).startsWith("'")).toBe(true);
    }
  );

  it('neutralises then quotes when both apply', () => {
    expect(csvTextCell('=HYPERLINK("x","y")')).toBe('"\'=HYPERLINK(""x"",""y"")"');
  });
});

describe('buildGstSummaryCsv', () => {
  it('writes the header, dated rows in the entity zone and an empty-month footer', () => {
    expect(buildGstSummaryCsv([], 'Australia/Sydney')).toBe(
      [
        'Date,Number,Type,Adjusts,Company,Amount before tax,GST,Total',
        'Charges,,,,,0.00,0.00,0.00',
        'Refunds and adjustment notes,,,,,0.00,0.00,0.00',
        'Net,,,,,0.00,0.00,0.00',
        '',
      ].join('\r\n')
    );
  });

  it('prints an invoice row in the billing company zone', () => {
    const csv = buildGstSummaryCsv([row({})], 'Australia/Sydney');

    expect(csv.split('\r\n')[1]).toBe(
      '2026-12-01,AU-INV-000001,Tax invoice,,Northwind Pty Ltd,2000.00,200.00,2200.00'
    );
  });

  it('prints an adjustment note negative with the invoice it adjusts', () => {
    const csv = buildGstSummaryCsv(
      [
        row({
          kind: 'adjustment_note',
          number: 'AU-ADJ-000001',
          originalNumber: 'AU-INV-000001',
          amountExTaxMinor: 100_000,
          taxMinor: 10_000,
          totalMinor: 110_000,
        }),
      ],
      'Australia/Sydney'
    );

    expect(csv.split('\r\n')[1]).toBe(
      '2026-12-01,AU-ADJ-000001,Adjustment note,AU-INV-000001,Northwind Pty Ltd,-1000.00,-100.00,-1100.00'
    );
  });

  it('totals charges, refunds and net', () => {
    const csv = buildGstSummaryCsv(
      [
        row({ id: 'a' }),
        row({
          id: 'b',
          number: 'AU-INV-000002',
          amountExTaxMinor: 50_000,
          taxMinor: 5_000,
          totalMinor: 55_000,
        }),
        row({
          id: 'c',
          kind: 'adjustment_note',
          number: 'AU-ADJ-000001',
          originalNumber: 'AU-INV-000001',
          amountExTaxMinor: 100_000,
          taxMinor: 10_000,
          totalMinor: 110_000,
        }),
      ],
      'Australia/Sydney'
    );

    const lines = csv.split('\r\n');
    expect(lines.slice(-4)).toEqual([
      'Charges,,,,,2500.00,250.00,2750.00',
      'Refunds and adjustment notes,,,,,-1000.00,-100.00,-1100.00',
      'Net,,,,,1500.00,150.00,1650.00',
      '',
    ]);
  });

  it('escapes a company name that holds a comma or starts a formula', () => {
    const csv = buildGstSummaryCsv(
      [row({ companyName: 'Smith, Jones' }), row({ id: 'x', companyName: '=1+1' })],
      'Australia/Sydney'
    );

    expect(csv).toContain(',"Smith, Jones",');
    expect(csv).toContain(",'=1+1,");
  });
});
