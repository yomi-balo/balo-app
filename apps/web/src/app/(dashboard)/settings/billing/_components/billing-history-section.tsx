import Link from 'next/link';
import { formatInTimeZone } from 'date-fns-tz';
import { ReceiptText } from 'lucide-react';
import { BILLING_ENTITY_HOME } from '@balo/shared/tax';
import { BaloCard } from '@/components/balo/card/balo-card';
import { SectionEmpty } from '@/components/balo/section/section-states';
import { buttonVariants } from '@/components/ui/button';
import { formatAud } from '@/lib/credit/display-constants';
import type {
  TopupHistoryDocument,
  TopupHistoryItem,
  TopupHistoryKind,
} from '@/lib/credit/topup-history';

interface BillingHistorySectionProps {
  /** Newest first. `null` means the history could not be loaded. */
  readonly history: readonly TopupHistoryItem[] | null;
}

const KIND_LABEL: Record<TopupHistoryKind, string> = {
  top_up: 'Top-up',
  auto_top_up: 'Auto top-up',
  end_of_call: 'End-of-call charge',
};

const DOCUMENT_LABEL: Record<TopupHistoryDocument['kind'], string> = {
  tax_invoice: 'Tax invoice',
  adjustment_note: 'Adjustment note',
};

/**
 * Rows are dated in the issuing company's time zone so a row and its tax invoice always show the
 * same day. Balo AU issues every document today and the history row carries no entity.
 */
const HISTORY_TIME_ZONE = BILLING_ENTITY_HOME.AU.timeZone;

function DocumentLink({ doc }: Readonly<{ doc: TopupHistoryDocument }>): React.JSX.Element {
  const label = DOCUMENT_LABEL[doc.kind];
  if (doc.number === null) {
    return (
      <span className="text-muted-foreground inline-flex min-h-11 items-center text-xs sm:min-h-0">
        {label} being prepared
      </span>
    );
  }
  return (
    <a
      href={`/billing/tax-documents/${doc.id}/pdf`}
      download
      aria-label={`Download ${label.toLowerCase()} ${doc.number}`}
      className="text-primary inline-flex min-h-11 items-center text-xs font-medium underline-offset-2 hover:underline sm:min-h-0"
    >
      {label}
    </a>
  );
}

function HistoryRow({ item }: Readonly<{ item: TopupHistoryItem }>): React.JSX.Element {
  return (
    <li className="flex flex-col gap-1.5 py-3.5">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-baseline sm:justify-between sm:gap-4">
        <div className="min-w-0">
          <p className="text-foreground text-sm font-medium">{KIND_LABEL[item.kind]}</p>
          <p className="text-muted-foreground text-xs">
            {formatInTimeZone(new Date(item.createdAtIso), HISTORY_TIME_ZONE, 'd MMM yyyy')}
          </p>
        </div>
        <dl className="flex w-full items-baseline justify-between gap-4 text-xs sm:w-auto sm:flex-none sm:justify-end sm:text-right">
          <div>
            <dt className="text-muted-foreground">Credit</dt>
            <dd className="text-foreground text-sm font-medium tabular-nums">
              {formatAud(item.creditMinor)}
            </dd>
          </div>
          {item.taxMinor > 0 && (
            <div>
              <dt className="text-muted-foreground">GST</dt>
              <dd className="text-foreground text-sm font-medium tabular-nums">
                {formatAud(item.taxMinor)}
              </dd>
            </div>
          )}
          <div>
            <dt className="text-muted-foreground">Total charged</dt>
            <dd className="text-foreground text-sm font-semibold tabular-nums">
              {formatAud(item.totalMinor)}
            </dd>
          </div>
        </dl>
      </div>
      {item.documents.length > 0 && (
        <div className="flex flex-wrap items-center gap-x-4 sm:gap-y-1">
          {item.documents.map((doc) => (
            <DocumentLink key={doc.id} doc={doc} />
          ))}
        </div>
      )}
    </li>
  );
}

/**
 * BAL-714 — the company's charge history on `/settings/billing`: every top-up, auto top-up and
 * end-of-call charge, with its GST and a download link for the tax invoice (and any adjustment
 * note). Holder-only: the page renders it inside the `MANAGE_BILLING` branch.
 *
 * All four states: loading comes from the page's `loading.tsx`; here are the empty invitation,
 * the load-failure notice (`history === null`) and the list.
 */
export function BillingHistorySection({
  history,
}: Readonly<BillingHistorySectionProps>): React.JSX.Element {
  return (
    <BaloCard
      as="section"
      id="billing-history"
      aria-labelledby="billing-history-title"
      className="p-6 sm:p-7"
    >
      <header className="mb-4">
        <h2
          id="billing-history-title"
          className="text-foreground text-base font-semibold tracking-tight"
        >
          Billing history
        </h2>
        <p className="text-muted-foreground mt-1 text-sm leading-relaxed">
          Your top-ups and charges, with a tax invoice for each one that includes GST.
        </p>
      </header>

      {history === null && (
        <p role="alert" className="text-muted-foreground text-sm">
          We couldn&apos;t load your billing history. Refresh the page to try again.
        </p>
      )}

      {history?.length === 0 && (
        <SectionEmpty
          icon={ReceiptText}
          title="Your top-ups and tax invoices will appear here"
          body="Each top-up shows up with its tax invoice, ready to download."
        >
          <Link href="/billing/top-up" className={buttonVariants({ variant: 'outline' })}>
            Top up
          </Link>
        </SectionEmpty>
      )}

      {history !== null && history.length > 0 && (
        <ul className="divide-border divide-y">
          {history.map((item) => (
            <HistoryRow key={item.id} item={item} />
          ))}
        </ul>
      )}
    </BaloCard>
  );
}
