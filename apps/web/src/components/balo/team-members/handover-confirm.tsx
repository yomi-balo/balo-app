'use client';

import { useCallback } from 'react';
import { Button } from '@/components/ui/button';

interface HandoverConfirmProps {
  /** The work's title. */
  title: string;
  /** The teammate who would take it over. */
  name: string;
  /** Replaces "Hand {title} to {name}" as the question (no trailing "?"); a proposal names whose it was. */
  question?: string;
  clientName: string;
  /** Cases only: the new client rate sentence; absent on a project. */
  rateLine?: string;
  /** Proposals only: replaces the generic "will be told" line with what moves and what is cancelled. */
  proposalLine?: string;
  /** The DOM id of "Cancel", which the caller focuses once the menu that opened this has closed. */
  cancelId: string;
  /** Another handover is in flight; "Hand over" waits for it. */
  busy?: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}

/**
 * The inline "Hand {title} to {name}?" confirm under a "Needs an expert" row. "Cancel" takes the
 * focus (so Enter never hands work over by accident) and saves nothing; "Hand over" is the solid
 * primary. Escape is Cancel. Flat: a border on a tinted fill, no shadow.
 */
export function HandoverConfirm({
  title,
  name,
  question = `Hand ${title} to ${name}`,
  clientName,
  rateLine,
  proposalLine,
  cancelId,
  busy = false,
  onCancel,
  onConfirm,
}: Readonly<HandoverConfirmProps>): React.JSX.Element {
  const handleKeyDown = useCallback(
    (event: React.KeyboardEvent<HTMLFieldSetElement>) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        onCancel();
      }
    },
    [onCancel]
  );

  return (
    <fieldset
      aria-label={question}
      onKeyDown={handleKeyDown}
      className="border-border bg-muted/60 mb-3 flex min-w-0 flex-wrap items-start justify-between gap-x-4 gap-y-3 rounded-2xl border px-4 py-3.5"
    >
      <div className="min-w-[220px] flex-1">
        <p className="text-foreground text-sm font-semibold">{question}?</p>
        <p className="text-muted-foreground mt-[3px] text-[13px] leading-relaxed">
          {proposalLine ?? `${clientName} will be told.`}
          {rateLine !== undefined && ` ${rateLine}`}
        </p>
        {busy && (
          <p className="text-muted-foreground mt-1 text-xs">
            Waiting for the other handover to finish…
          </p>
        )}
      </div>
      <div className="flex gap-1.5">
        <Button
          id={cancelId}
          type="button"
          variant="outline"
          onClick={onCancel}
          className="min-h-11 sm:min-h-9"
        >
          Cancel
        </Button>
        <Button type="button" disabled={busy} onClick={onConfirm} className="min-h-11 sm:min-h-9">
          Hand over
        </Button>
      </div>
    </fieldset>
  );
}
