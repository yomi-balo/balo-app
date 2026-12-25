'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Lock } from 'lucide-react';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { InfoNote, SectionCard } from '@/components/balo/section/section-states';
import { formatZonedLongDate } from '@/lib/format/local-date';
import { InlineChangePanel } from '../../config/tax/_components/inline-change-panel';
import { setCompanyDeliveredToAustraliaAction } from '../_actions/set-company-delivered-to-australia';

interface CompanyTeamInAustraliaSectionProps {
  companyId: string;
  deliveredToAustralia: boolean;
  setAtIso: string | null;
  canManage: boolean;
}

const SWITCH_ID = 'company-team-in-australia';
const HELP_ID = 'company-team-in-australia-help';
const PANEL_ID = 'company-team-in-australia-panel';
/** Balo staff work in Melbourne, so a change date reads as the day it landed there. */
const STAFF_ZONE = 'Australia/Melbourne';

/**
 * The company-wide "work is delivered to a team in Australia" tax switch. Toggling opens the shared
 * inline change panel (a reason is required), so the write, the toast and the refresh follow the
 * tax-config pattern. The switch shows the saved value, never the pending one, and stays locked
 * while the panel is open. Focus returns to the switch when the panel closes.
 */
export function CompanyTeamInAustraliaSection({
  companyId,
  deliveredToAustralia,
  setAtIso,
  canManage,
}: Readonly<CompanyTeamInAustraliaSectionProps>): React.JSX.Element {
  const [open, setOpen] = useState(false);
  // A save lands before the refreshed props do, so hold the saved value until they change.
  const [savedValue, setSavedValue] = useState<boolean | null>(null);
  const [propValue, setPropValue] = useState(deliveredToAustralia);
  if (propValue !== deliveredToAustralia) {
    setPropValue(deliveredToAustralia);
    setSavedValue(null);
  }
  const shown = savedValue ?? deliveredToAustralia;
  const next = !shown;

  const switchRef = useRef<HTMLButtonElement>(null);
  const restoreFocusRef = useRef(false);
  // The switch is disabled while the panel is open, so focus can only move once it has closed.
  useEffect(() => {
    if (!open && restoreFocusRef.current) {
      restoreFocusRef.current = false;
      switchRef.current?.focus();
    }
  }, [open]);

  const handleToggle = useCallback((): void => setOpen(true), []);
  const handleClose = useCallback((): void => {
    restoreFocusRef.current = true;
    setOpen(false);
  }, []);
  const handleDone = useCallback((): void => {
    setSavedValue(next);
    handleClose();
  }, [next, handleClose]);
  const submit = useCallback(
    (reason: string) =>
      setCompanyDeliveredToAustraliaAction({ companyId, deliveredToAustralia: next, reason }),
    [companyId, next]
  );

  return (
    <SectionCard title="Tax" description="Each change is recorded on the Lookup timeline.">
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <Label htmlFor={SWITCH_ID} className="text-sm font-semibold">
            Work is delivered to a team in Australia
          </Label>
          <div id={HELP_ID} className="text-muted-foreground mt-1 text-[13px] leading-relaxed">
            <p>
              For an overseas client buying work for its Australian team. Each project adds GST when
              its tax locks; projects already locked keep their tax. Only affects overseas clients.
            </p>
            {setAtIso !== null && <p>Last changed {formatZonedLongDate(setAtIso, STAFF_ZONE)}</p>}
          </div>
        </div>
        <Switch
          ref={switchRef}
          id={SWITCH_ID}
          aria-describedby={HELP_ID}
          checked={shown}
          disabled={!canManage || open}
          onCheckedChange={handleToggle}
        />
      </div>
      {open && (
        <InlineChangePanel
          id={PANEL_ID}
          title={next ? 'Apply GST: team in Australia' : 'Remove: team in Australia'}
          confirmLabel={next ? 'Apply GST' : 'Remove'}
          placeholder="For example: all of the work is for their Sydney team."
          foot="Applies to projects whose tax hasn't locked yet."
          submit={submit}
          onCancel={handleClose}
          onDone={handleDone}
        />
      )}
      {!canManage && (
        <div className="mt-4">
          <InfoNote icon={Lock}>
            You can see this but not change it. Changing it needs “Approve kickoff and start
            delivery on any request” access.
          </InfoNote>
        </div>
      )}
    </SectionCard>
  );
}
