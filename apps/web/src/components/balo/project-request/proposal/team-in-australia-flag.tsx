'use client';

import { useCallback, useState } from 'react';
import { InlineChangePanel } from '@/app/(dashboard)/admin/config/tax/_components/inline-change-panel';
import { Checkbox } from '@/components/ui/checkbox';
import { setDeliveredToAustraliaAction } from '@/app/(dashboard)/projects/[requestId]/_actions/set-delivered-to-australia';

interface TeamInAustraliaFlagProps {
  requestId: string;
  deliveredToAustralia: boolean;
}

const CHECKBOX_ID = 'team-in-australia';
const PANEL_ID = 'team-in-australia-flag';

/**
 * BAL-713 — the "work is delivered to a team in Australia" flag on an overseas client's tax.
 * Toggling opens the shared inline change panel (a reason is required), so the write, the toast
 * and the refresh all follow the tax-config pattern. The checkbox reflects the saved value and
 * stays locked while the panel is open.
 */
export function TeamInAustraliaFlag({
  requestId,
  deliveredToAustralia,
}: Readonly<TeamInAustraliaFlagProps>): React.JSX.Element {
  const [open, setOpen] = useState(false);
  const next = !deliveredToAustralia;

  const handleToggle = useCallback((): void => setOpen(true), []);
  const handleClose = useCallback((): void => setOpen(false), []);
  const submit = useCallback(
    (reason: string) =>
      setDeliveredToAustraliaAction({ requestId, deliveredToAustralia: next, reason }),
    [requestId, next]
  );

  return (
    <div className="flex flex-col">
      <div className="flex items-start gap-2.5">
        <Checkbox
          id={CHECKBOX_ID}
          className="mt-0.5"
          checked={deliveredToAustralia || open}
          disabled={open}
          onCheckedChange={handleToggle}
        />
        <div>
          <label htmlFor={CHECKBOX_ID} className="text-foreground text-[13px] font-medium">
            Work is delivered to a team in Australia
          </label>
          <p className="text-muted-foreground text-[11.5px] leading-relaxed">
            For an overseas client buying work for its Australian team. Adds GST.
          </p>
        </div>
      </div>
      {open && (
        <InlineChangePanel
          id={PANEL_ID}
          title={next ? 'Apply GST: team in Australia' : 'Remove: team in Australia'}
          confirmLabel={next ? 'Apply GST' : 'Remove'}
          placeholder="For example: the work is for Contoso's Sydney office."
          foot="Can change until the tax locks."
          submit={submit}
          onCancel={handleClose}
          onDone={handleClose}
        />
      )}
    </div>
  );
}
