import 'server-only';

import {
  creditLedgerRepository,
  taxDocumentsRepository,
  type CashInReason,
  type TaxDocumentSummary,
  type TopupHistoryRow,
} from '@balo/db';

/** How a charge reads in the history list. */
export type TopupHistoryKind = 'top_up' | 'auto_top_up' | 'end_of_call';

/** A tax invoice or adjustment note for one charge. No Stripe ids, no storage keys. */
export interface TopupHistoryDocument {
  id: string;
  kind: 'tax_invoice' | 'adjustment_note';
  /** Null while the document is being prepared. */
  number: string | null;
}

/** One card charge that credited the wallet, projected for the browser. */
export interface TopupHistoryItem {
  id: string;
  kind: TopupHistoryKind;
  createdAtIso: string;
  /** What the wallet received, AUD minor units. */
  creditMinor: number;
  /** The tax inside the charge; 0 when none was charged. */
  taxMinor: number;
  /** What the card paid. */
  totalMinor: number;
  /** The invoice first, then any adjustment notes, oldest first. */
  documents: TopupHistoryDocument[];
}

const KIND_BY_REASON: Record<CashInReason, TopupHistoryKind> = {
  manual_purchase: 'top_up',
  auto_topup: 'auto_top_up',
  overdraft_settlement: 'end_of_call',
};

/** Invoices sort ahead of notes; the repository already orders each kind oldest first. */
function documentsByLedgerEntry(
  documents: readonly TaxDocumentSummary[]
): Map<string, TopupHistoryDocument[]> {
  const grouped = new Map<string, TopupHistoryDocument[]>();
  const ordered = [
    ...documents.filter((doc) => doc.kind === 'tax_invoice'),
    ...documents.filter((doc) => doc.kind === 'adjustment_note'),
  ];
  for (const doc of ordered) {
    const list = grouped.get(doc.creditLedgerId) ?? [];
    list.push({ id: doc.id, kind: doc.kind, number: doc.number });
    grouped.set(doc.creditLedgerId, list);
  }
  return grouped;
}

function toItem(
  row: TopupHistoryRow,
  documents: ReadonlyMap<string, TopupHistoryDocument[]>
): TopupHistoryItem {
  const taxMinor = row.taxMinor ?? 0;
  return {
    id: row.id,
    kind: KIND_BY_REASON[row.reason],
    createdAtIso: row.createdAt.toISOString(),
    creditMinor: row.amountMinor,
    taxMinor,
    totalMinor: row.chargedAmountMinor ?? row.amountMinor + taxMinor,
    documents: documents.get(row.id) ?? [],
  };
}

/**
 * The wallet's charge history, newest first, each with its tax documents (BAL-714). Callers must
 * already have established `MANAGE_BILLING` for the wallet's company.
 */
export async function loadTopupHistory(walletId: string): Promise<TopupHistoryItem[]> {
  const rows = await creditLedgerRepository.listTopupHistory(walletId);
  const documents = documentsByLedgerEntry(
    await taxDocumentsRepository.listByLedgerEntryIds(rows.map((row) => row.id))
  );
  return rows.map((row) => toItem(row, documents));
}
