'use client';

import { useCallback, useState } from 'react';
import Link from 'next/link';
import { InlineChangePanel } from '@/app/(dashboard)/admin/config/tax/_components/inline-change-panel';
import { Checkbox } from '@/components/ui/checkbox';
import { setDeliveredToAustraliaAction } from '@/app/(dashboard)/projects/[requestId]/_actions/set-delivered-to-australia';

interface TeamInAustraliaFlagProps {
  requestId: string;
  /** The request's company, whose admin page holds the company-wide flag. */
  companyId: string;
  /** The request's own flag. */
  deliveredToAustralia: boolean;
  /** Set when the whole company is flagged, which this per-request toggle cannot change. */
  companyFlagCompanyId: string | null;
}

const CHECKBOX_ID = 'team-in-australia';
const PANEL_ID = 'team-in-australia-flag';

/**
 * BAL-713 — the "work is delivered to a team in Australia" flag on an overseas client's tax.
 * Toggling opens the shared inline change panel (a reason is required), so the write, the toast
 * and the refresh all follow the tax-config pattern. The checkbox reflects the saved value and
 * stays locked while the panel is open. When the company-wide flag is on (BAL-719) the checkbox
 * is checked, and locked unless the request is also flagged on its own, which can still be
 * removed. The company page, where the company-wide flag lives, is linked either way.
 */
export function TeamInAustraliaFlag({
  requestId,
  companyId,
  deliveredToAustralia,
  companyFlagCompanyId,
}: Readonly<TeamInAustraliaFlagProps>): React.JSX.Element {
  const [open, setOpen] = useState(false);
  const companyFlagged = companyFlagCompanyId !== null;
  const companyFlagOnly = companyFlagged && !deliveredToAustralia;
  const next = !deliveredToAustralia;

  const handleToggle = useCallback((): void => setOpen(true), []);
  const handleClose = useCallback((): void => setOpen(false), []);
  const submit = useCallback(
    (reason: string) =>
      setDeliveredToAustraliaAction({ requestId, deliveredToAustralia: next, reason }),
    [requestId, next]
  );

  let helper = 'For an overseas client buying work for its Australian team. Adds GST.';
  if (companyFlagged) {
    helper = 'Set for every project from this company. Adds GST.';
  }

  return (
    <div className="flex flex-col">
      <div className="flex items-start gap-2.5">
        <Checkbox
          id={CHECKBOX_ID}
          className="mt-0.5"
          checked={companyFlagged || deliveredToAustralia || open}
          disabled={companyFlagOnly || open}
          onCheckedChange={handleToggle}
        />
        <div>
          <label htmlFor={CHECKBOX_ID} className="text-foreground text-[13px] font-medium">
            Work is delivered to a team in Australia
          </label>
          <p className="text-muted-foreground text-[11.5px] leading-relaxed">{helper}</p>
          {companyFlagged && deliveredToAustralia && (
            <p className="text-muted-foreground text-[11.5px] leading-relaxed">
              This project is also flagged on its own.
            </p>
          )}
          <Link
            href={`/admin/companies/${companyFlagCompanyId ?? companyId}`}
            className="text-primary text-[11.5px] font-medium underline-offset-2 hover:underline"
          >
            {companyFlagged ? 'Change it on the company page' : 'Set it for every project'}
          </Link>
        </div>
      </div>
      {open && !companyFlagOnly && (
        <InlineChangePanel
          id={PANEL_ID}
          title={next ? 'Apply GST: team in Australia' : 'Remove: team in Australia'}
          confirmLabel={next ? 'Apply GST' : 'Remove'}
          placeholder="For example: the work is for Contoso's Sydney office."
          foot={
            companyFlagged
              ? 'GST still applies from the company-wide flag.'
              : 'Can change until the tax locks.'
          }
          submit={submit}
          onCancel={handleClose}
          onDone={handleClose}
        />
      )}
    </div>
  );
}
