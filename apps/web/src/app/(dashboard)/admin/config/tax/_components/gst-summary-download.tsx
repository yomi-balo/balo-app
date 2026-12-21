'use client';

import { useCallback, useMemo, useState, type ChangeEvent } from 'react';
import { Download } from 'lucide-react';
import { SectionCard } from '@/components/balo/section/section-states';
import { buttonVariants } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { cn } from '@/lib/utils';
import { recentGstSummaryMonths } from '../_lib/gst-summary-period';
import type { BillingEntityDto } from '../_lib/tax-config-types';

const SELECT_CLASS =
  'border-input h-9 w-full rounded-md border bg-[var(--input-bg)] px-3 py-1 text-base shadow-xs outline-none focus-visible:border-ring focus-visible:ring-ring/50 focus-visible:ring-[3px] md:text-sm';

/** How far back the month picker goes. */
const MONTHS_BACK = 24;

const MONTH_NAMES = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
] as const;

/** "2026-12" → "December 2026". */
function monthLabel(month: string): string {
  const [year = '', mm = '1'] = month.split('-');
  return `${MONTH_NAMES[Number(mm) - 1] ?? ''} ${year}`;
}

interface GstSummaryDownloadProps {
  entities: readonly BillingEntityDto[];
}

/**
 * The GST summary download: pick a billing company and a month, then save the CSV. The link goes
 * to the gated `gst-summary` route handler, which re-checks `MANAGE_BILLING_CONFIG`; this card
 * only renders for holders of it.
 */
export function GstSummaryDownload({
  entities,
}: Readonly<GstSummaryDownloadProps>): React.JSX.Element {
  const months = useMemo(() => recentGstSummaryMonths(new Date(), MONTHS_BACK), []);
  const [entity, setEntity] = useState<string>(entities[0]?.code ?? '');
  // BAS-style reporting runs on the month just finished, so start there.
  const [month, setMonth] = useState<string>(months[1] ?? months[0] ?? '');

  const onEntityChange = useCallback(
    (event: ChangeEvent<HTMLSelectElement>): void => setEntity(event.target.value),
    []
  );
  const onMonthChange = useCallback(
    (event: ChangeEvent<HTMLSelectElement>): void => setMonth(event.target.value),
    []
  );

  const href = `/admin/config/tax/gst-summary?entity=${encodeURIComponent(entity)}&month=${encodeURIComponent(month)}`;

  return (
    <SectionCard
      title="GST summary"
      description="Every tax invoice and adjustment note issued in a month, with totals, as a CSV for the accountant."
    >
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
        <div className="flex flex-1 flex-col gap-1.5">
          <Label htmlFor="gst-summary-entity">Billing company</Label>
          <select
            id="gst-summary-entity"
            className={SELECT_CLASS}
            value={entity}
            onChange={onEntityChange}
          >
            {entities.map((option) => (
              <option key={option.code} value={option.code}>
                {option.displayName}
              </option>
            ))}
          </select>
        </div>
        <div className="flex flex-1 flex-col gap-1.5">
          <Label htmlFor="gst-summary-month">Month</Label>
          <select
            id="gst-summary-month"
            className={SELECT_CLASS}
            value={month}
            onChange={onMonthChange}
          >
            {months.map((option) => (
              <option key={option} value={option}>
                {monthLabel(option)}
              </option>
            ))}
          </select>
        </div>
        <a
          href={href}
          download
          className={cn(buttonVariants({ variant: 'outline' }), 'gap-2 sm:flex-none')}
        >
          <Download className="size-4" aria-hidden="true" />
          Download CSV
        </a>
      </div>
    </SectionCard>
  );
}
