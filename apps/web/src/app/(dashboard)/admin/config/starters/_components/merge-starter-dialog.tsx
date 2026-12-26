'use client';

import { useCallback, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { MERGE_EFFECT_FOLLOWUP, requestsLabel } from '../_lib/starter-copy';
import type { MergeTargetDto } from '../_lib/starters-admin-types';

export interface MergeSource {
  id: string;
  label: string;
  allTime: number;
  closestStarterId: string | null;
}

interface MergeStarterDialogProps {
  source: MergeSource;
  /** Live starters, in order. The source itself is filtered out here. */
  targets: readonly MergeTargetDto[];
  busy: boolean;
  onMerge: (targetId: string) => void;
  onClose: () => void;
}

/** Choose the live option that already covers the same need, with the new count shown first. */
export function MergeStarterDialog({
  source,
  targets,
  busy,
  onMerge,
  onClose,
}: Readonly<MergeStarterDialogProps>): React.JSX.Element {
  const choices = targets.filter((target) => target.id !== source.id);
  const closestIsChoice = choices.some((target) => target.id === source.closestStarterId);
  const [targetId, setTargetId] = useState<string | null>(
    closestIsChoice ? source.closestStarterId : null
  );
  const target = choices.find((choice) => choice.id === targetId);
  const title = `Merge “${source.label}”`;

  const handleOpenChange = useCallback(
    (open: boolean): void => {
      if (!open) onClose();
    },
    [onClose]
  );
  const handleChoice = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>): void => setTargetId(event.target.value),
    []
  );
  const confirm = useCallback((): void => {
    if (target !== undefined) onMerge(target.id);
  }, [onMerge, target]);

  return (
    <Dialog open onOpenChange={handleOpenChange}>
      <DialogContent className="sm:max-w-[520px]">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>
            Choose the option that already covers the same need.
          </DialogDescription>
        </DialogHeader>
        <fieldset className="flex min-w-0 flex-col gap-2 border-0 p-0">
          <legend className="mb-2 text-sm font-medium">Merge into</legend>
          {choices.map((choice) => (
            <label
              key={choice.id}
              className={`flex min-h-12 cursor-pointer items-center gap-3 rounded-[10px] border px-4 py-2 ${
                choice.id === targetId ? 'border-primary bg-primary/5' : 'border-border'
              }`}
            >
              <input
                type="radio"
                name="merge-target"
                value={choice.id}
                checked={choice.id === targetId}
                onChange={handleChoice}
                className="accent-primary size-4"
              />
              <span className="flex-1 text-sm font-medium">{choice.label}</span>
              {choice.id === source.closestStarterId && (
                <span className="text-muted-foreground text-sm">Closest match</span>
              )}
            </label>
          ))}
        </fieldset>
        {target !== undefined && (
          <div className="bg-muted flex flex-col gap-1.5 rounded-[10px] p-4 text-sm">
            <span className="font-medium">
              “{target.label}” goes from {target.allTime} to{' '}
              {requestsLabel(target.allTime + source.allTime)}.
            </span>
            <span>{MERGE_EFFECT_FOLLOWUP}</span>
          </div>
        )}
        <DialogFooter>
          <Button type="button" variant="ghost" className="h-11" onClick={onClose}>
            Cancel
          </Button>
          <Button
            type="button"
            className="h-11"
            disabled={target === undefined || busy}
            onClick={confirm}
          >
            {busy && (
              <Loader2 className="animate-spin motion-reduce:animate-none" aria-hidden="true" />
            )}
            {busy ? 'Merging…' : 'Merge'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
