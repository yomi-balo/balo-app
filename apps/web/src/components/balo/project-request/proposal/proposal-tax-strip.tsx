'use client';

import { cn } from '@/lib/utils';
import { AddCompanyCountryButton } from '@/components/balo/company/add-company-country-button';
import { TAX_ASK_COUNTRY_PROMPT, taxStripView } from './proposal-tax-copy';
import type { ProposalReviewDoc } from './proposal-review-types';

interface ProposalTaxStripProps {
  doc: ProposalReviewDoc;
  /** Set only for a `manage_billing` holder on the signed-in proposal page. */
  countryPrompt: { companyId: string } | null;
}

/**
 * The tax rows under the summary box's total (BAL-712, ADR-1066), flat on the card: the tax,
 * the total including it, and the fine print. With no country it invites one instead. Renders
 * nothing for a `no_rule` or absent preview. All copy comes from `proposal-tax-copy.ts`, shared
 * with the PDF, the accept dialog and the email.
 */
export function ProposalTaxStrip({
  doc,
  countryPrompt,
}: Readonly<ProposalTaxStripProps>): React.JSX.Element | null {
  const view = taxStripView(doc);
  if (view === null) return null;

  if (view.kind === 'ask') {
    return (
      <div
        data-testid="proposal-tax-strip"
        className="border-border bg-card flex flex-wrap items-center justify-between gap-x-3 gap-y-2 border-b px-4 py-2.5"
      >
        <p className="text-muted-foreground text-xs">
          {countryPrompt === null
            ? `Ask an admin of ${doc.clientCompanyName} to add its country.`
            : TAX_ASK_COUNTRY_PROMPT}
        </p>
        {countryPrompt !== null && <AddCompanyCountryButton companyId={countryPrompt.companyId} />}
      </div>
    );
  }

  return (
    <div data-testid="proposal-tax-strip" className="border-border bg-card border-b px-4 py-2.5">
      <ul className="flex flex-col gap-1">
        {view.rows.map((row) => (
          <li
            key={row.label}
            className={cn(
              'flex items-baseline justify-between gap-3 text-[13px]',
              row.strong ? 'text-foreground font-semibold' : 'text-muted-foreground'
            )}
          >
            <span>{row.label}</span>
            {row.value !== null && <span className="font-mono tabular-nums">{row.value}</span>}
          </li>
        ))}
      </ul>
      <p className="text-muted-foreground mt-1.5 text-xs">{view.fine}</p>
    </div>
  );
}
