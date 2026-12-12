'use client';

import { useCallback, useEffect, useRef } from 'react';
import { TriangleAlert } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { firstNameOf, removeConfirmBody, upcomingCaution } from './members-format';

interface RemoveConfirmProps {
  name: string;
  partyName: string;
  /** Consultations this person booked for the next 15 days; 0 shows no caution. */
  upcoming: number;
  busy: boolean;
  onKeep: () => void;
  onRemove: () => void;
}

/**
 * The inline "Remove {name} from {team}?" confirm that replaces a member's row. "Keep" holds the
 * emphasis and the focus (so Enter never removes by accident); "Remove" is a ghost with
 * destructive text and goes inert while the removal is in flight. Escape is Keep. Flat: a
 * border on a tinted fill, no shadow (cards are flat).
 */
export function RemoveConfirm({
  name,
  partyName,
  upcoming,
  busy,
  onKeep,
  onRemove,
}: Readonly<RemoveConfirmProps>): React.JSX.Element {
  const first = firstNameOf(name);
  const keepRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    keepRef.current?.focus();
  }, []);

  const handleKeep = useCallback(() => {
    if (!busy) onKeep();
  }, [busy, onKeep]);

  const handleRemove = useCallback(() => {
    if (!busy) onRemove();
  }, [busy, onRemove]);

  const handleKeyDown = useCallback(
    (event: React.KeyboardEvent<HTMLDivElement>) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        handleKeep();
      }
    },
    [handleKeep]
  );

  return (
    <div
      role="group"
      aria-label={`Remove ${name}`}
      aria-busy={busy}
      onKeyDown={handleKeyDown}
      className="border-border bg-muted/60 my-2.5 flex flex-wrap items-start justify-between gap-x-4 gap-y-3 rounded-2xl border px-4 py-3.5"
    >
      <div className="min-w-[220px] flex-1">
        <p className="text-foreground text-sm font-semibold">
          Remove {name} from {partyName}?
        </p>
        <p className="text-muted-foreground mt-[3px] text-[13px] leading-relaxed">
          {removeConfirmBody(first, partyName)}
        </p>
        {upcoming > 0 && (
          <p className="text-warning-strong mt-1.5 flex items-start gap-1.5 text-[13px] leading-relaxed">
            <TriangleAlert className="mt-[3px] h-3.5 w-3.5 flex-none" aria-hidden="true" />
            <span>{upcomingCaution(first, upcoming, partyName)}</span>
          </p>
        )}
      </div>
      <div className="flex gap-1.5">
        <Button
          ref={keepRef}
          type="button"
          variant="outline"
          aria-disabled={busy}
          onClick={handleKeep}
          className="min-h-11 aria-disabled:opacity-60 aria-disabled:active:scale-100 sm:min-h-9"
        >
          Keep {first}
        </Button>
        <Button
          type="button"
          variant="ghost"
          aria-disabled={busy}
          onClick={handleRemove}
          className="text-destructive-strong hover:text-destructive-strong min-h-11 aria-disabled:opacity-60 aria-disabled:active:scale-100 sm:min-h-9"
        >
          {busy ? 'Removing…' : 'Remove'}
        </Button>
      </div>
    </div>
  );
}
