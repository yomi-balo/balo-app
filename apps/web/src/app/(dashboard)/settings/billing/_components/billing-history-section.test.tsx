import { describe, it, expect } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import type { TopupHistoryItem } from '@/lib/credit/topup-history';
import { BillingHistorySection } from './billing-history-section';

const TAXED: TopupHistoryItem = {
  id: 'ledger-1',
  kind: 'top_up',
  createdAtIso: '2026-12-10T01:00:00.000Z',
  creditMinor: 200_000,
  taxMinor: 20_000,
  totalMinor: 220_000,
  documents: [
    { id: 'inv-1', kind: 'tax_invoice', number: 'AU-INV-000001' },
    { id: 'note-1', kind: 'adjustment_note', number: 'AU-ADJ-000001' },
  ],
};

const UNTAXED: TopupHistoryItem = {
  id: 'ledger-2',
  kind: 'end_of_call',
  createdAtIso: '2026-12-01T01:00:00.000Z',
  creditMinor: 1_200,
  taxMinor: 0,
  totalMinor: 1_200,
  documents: [],
};

describe('BillingHistorySection', () => {
  it('lists each charge with its credit, GST and total charged', () => {
    render(<BillingHistorySection history={[TAXED]} />);

    const row = screen.getByRole('listitem');
    expect(within(row).getByText('Top-up')).toBeInTheDocument();
    expect(within(row).getByText('10 Dec 2026')).toBeInTheDocument();
    expect(within(row).getByText('A$2,000.00')).toBeInTheDocument();
    expect(within(row).getByText('A$200.00')).toBeInTheDocument();
    expect(within(row).getByText('A$2,200.00')).toBeInTheDocument();
  });

  it("dates a row in Sydney's day so it matches its tax invoice", () => {
    render(
      <BillingHistorySection history={[{ ...TAXED, createdAtIso: '2026-12-20T20:30:00.000Z' }]} />
    );

    expect(screen.getByText('21 Dec 2026')).toBeInTheDocument();
  });

  it('stacks the amounts under the label on narrow widths and gives links a tall tap target', () => {
    render(<BillingHistorySection history={[TAXED]} />);

    const row = screen.getByRole('listitem');
    expect(row.querySelector('dl')).toHaveClass('w-full', 'sm:w-auto');
    expect(screen.getByRole('link', { name: /tax invoice/i })).toHaveClass('min-h-11');
  });

  it('labels each kind of charge and hides GST when none was charged', () => {
    render(<BillingHistorySection history={[UNTAXED]} />);

    expect(screen.getByText('End-of-call charge')).toBeInTheDocument();
    expect(screen.queryByText('GST')).not.toBeInTheDocument();
  });

  it('links the tax invoice and adjustment note to the PDF route, as downloads', () => {
    render(<BillingHistorySection history={[TAXED]} />);

    const invoice = screen.getByRole('link', { name: 'Download tax invoice AU-INV-000001' });
    expect(invoice).toHaveAttribute('href', '/billing/tax-documents/inv-1/pdf');
    expect(invoice).toHaveAttribute('download');
    const note = screen.getByRole('link', { name: 'Download adjustment note AU-ADJ-000001' });
    expect(note).toHaveAttribute('href', '/billing/tax-documents/note-1/pdf');
  });

  it('says a pending invoice is being prepared instead of linking it', () => {
    render(
      <BillingHistorySection
        history={[{ ...TAXED, documents: [{ id: 'inv-1', kind: 'tax_invoice', number: null }] }]}
      />
    );

    expect(screen.getByText('Tax invoice being prepared')).toBeInTheDocument();
    expect(screen.queryByRole('link')).not.toBeInTheDocument();
  });

  it('invites a first top-up when there is no history', () => {
    render(<BillingHistorySection history={[]} />);

    expect(screen.getByText('Your top-ups and tax invoices will appear here')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Top up' })).toHaveAttribute('href', '/billing/top-up');
  });

  it('shows a load failure notice and no list when the history is null', () => {
    render(<BillingHistorySection history={null} />);

    expect(screen.getByRole('alert')).toHaveTextContent("We couldn't load your billing history");
    expect(screen.queryByRole('list')).not.toBeInTheDocument();
  });

  it('is a labelled region anchored for the pending-document redirect', () => {
    const { container } = render(<BillingHistorySection history={[]} />);

    expect(container.querySelector('#billing-history')).not.toBeNull();
    expect(screen.getByRole('region', { name: 'Billing history' })).toBeInTheDocument();
  });
});
