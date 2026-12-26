'use client';

import { useCallback, useMemo, useState } from 'react';
import { Loader2 } from 'lucide-react';
import {
  REQUEST_STARTER_LABEL_MAX,
  REQUEST_STARTER_SLOTS,
  REQUEST_STARTER_TEXT_MAX,
  type RequestStarterPin,
} from '@balo/shared/project-requests';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { addDaysToIsoDay, describePinEffect, type PinEffectRow } from '../_lib/pin-effect';
import {
  AT_MINIMUM_NOTE,
  DIALOG_WORDS,
  LABEL_TAKEN_ERROR,
  type DialogKind,
} from '../_lib/starter-copy';
import type { StarterActionResult, StarterDto } from '../_lib/starters-admin-types';

export interface StarterFormValues {
  label: string;
  text: string;
  pin: RequestStarterPin | null;
}

/** The starter being edited, or `new` for a blank form. */
export type EditTarget = { kind: 'new' } | { kind: 'suggested' | 'live'; starter: StarterDto };

const DEFAULT_PIN_DAYS = 30;
const PIN_EFFECT_ID = 'pin-effect';

interface StarterDialogProps {
  target: EditTarget;
  /** Live starters with their order and pins, for the pin preview. */
  liveRows: readonly PinEffectRow[];
  today: string;
  busy: boolean;
  onSave: (values: StarterFormValues) => Promise<StarterActionResult>;
  onMerge: (id: string) => void;
  onHide: (id: string) => void;
  onClose: () => void;
}

/** Add an option, edit one, or edit-and-approve a suggestion. Live options also merge or hide. */
export function StarterDialog({
  target,
  liveRows,
  today,
  busy,
  onSave,
  onMerge,
  onHide,
  onClose,
}: Readonly<StarterDialogProps>): React.JSX.Element {
  const current = target.kind === 'new' ? null : target.starter;
  const words = DIALOG_WORDS[target.kind satisfies DialogKind];
  const [label, setLabel] = useState(current?.label ?? '');
  const [text, setText] = useState(current?.text ?? '');
  const initialPin = current?.pin ?? null;
  const [pinned, setPinned] = useState(initialPin !== null);
  const [startDate, setStartDate] = useState(initialPin?.startDate ?? today);
  const [endDate, setEndDate] = useState(
    initialPin?.endDate ?? addDaysToIsoDay(today, DEFAULT_PIN_DAYS)
  );
  const [labelError, setLabelError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);

  const datesOk = !pinned || (startDate !== '' && endDate !== '' && startDate <= endDate);
  const datesInvalid = pinned && !datesOk;
  const canSave = label.trim() !== '' && text.trim() !== '' && datesOk && !busy;
  const liveCount = liveRows.length;
  const atMinimum = target.kind === 'live' && liveCount <= REQUEST_STARTER_SLOTS;

  const effect = useMemo(
    () =>
      pinned
        ? describePinEffect(
            liveRows,
            {
              id: target.kind === 'live' ? target.starter.id : null,
              label: label.trim(),
              pin: { startDate, endDate },
            },
            today
          )
        : null,
    [pinned, liveRows, target, label, startDate, endDate, today]
  );

  const handleOpenChange = useCallback(
    (open: boolean): void => {
      if (!open) onClose();
    },
    [onClose]
  );
  const handleLabel = useCallback((event: React.ChangeEvent<HTMLInputElement>): void => {
    setLabel(event.target.value);
    setLabelError(null);
  }, []);
  const handleText = useCallback(
    (event: React.ChangeEvent<HTMLTextAreaElement>): void => setText(event.target.value),
    []
  );
  const handlePinned = useCallback((checked: boolean | 'indeterminate'): void => {
    setPinned(checked === true);
  }, []);
  const handleStart = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>): void => setStartDate(event.target.value),
    []
  );
  const handleEnd = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>): void => setEndDate(event.target.value),
    []
  );

  const save = useCallback(async (): Promise<void> => {
    setLabelError(null);
    setFormError(null);
    const result = await onSave({
      label: label.trim(),
      text: text.trim(),
      pin: pinned ? { startDate, endDate } : null,
    });
    if (result.success) return;
    if (result.code === 'label_taken') setLabelError(LABEL_TAKEN_ERROR);
    else setFormError(result.error);
  }, [onSave, label, text, pinned, startDate, endDate]);

  const merge = useCallback((): void => {
    if (current !== null) onMerge(current.id);
  }, [current, onMerge]);
  const hide = useCallback((): void => {
    if (current !== null) onHide(current.id);
  }, [current, onHide]);

  return (
    <Dialog open onOpenChange={handleOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-[520px]">
        <DialogHeader>
          <DialogTitle>{words.title}</DialogTitle>
          <DialogDescription>
            Clients see the label on a tile, and the text fills the box when they pick it.
          </DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-5">
          <div className="flex flex-col gap-1.5">
            <div className="flex items-center justify-between gap-4">
              <Label htmlFor="starter-label">Label</Label>
              <span className="text-muted-foreground text-sm">
                {label.length} / {REQUEST_STARTER_LABEL_MAX}
              </span>
            </div>
            <Input
              id="starter-label"
              value={label}
              maxLength={REQUEST_STARTER_LABEL_MAX}
              required
              aria-required="true"
              onChange={handleLabel}
              aria-invalid={labelError !== null}
              aria-describedby={labelError === null ? undefined : 'starter-label-error'}
            />
            {labelError !== null && (
              <p id="starter-label-error" className="text-destructive text-xs font-medium">
                {labelError}
              </p>
            )}
          </div>
          <div className="flex flex-col gap-1.5">
            <div className="flex items-center justify-between gap-4">
              <Label htmlFor="starter-text">What it fills in</Label>
              <span className="text-muted-foreground text-sm">
                {text.length} / {REQUEST_STARTER_TEXT_MAX}
              </span>
            </div>
            <Textarea
              id="starter-text"
              rows={3}
              value={text}
              maxLength={REQUEST_STARTER_TEXT_MAX}
              required
              aria-required="true"
              onChange={handleText}
            />
            <span className="text-muted-foreground text-sm">
              Leave the sentence unfinished so the client completes it.
            </span>
          </div>
          <div className="flex flex-col gap-3">
            <div className="flex min-h-11 items-center gap-2.5">
              <Checkbox id="starter-pinned" checked={pinned} onCheckedChange={handlePinned} />
              <Label htmlFor="starter-pinned" className="font-medium">
                Pin to the front for a set time
              </Label>
            </div>
            {pinned && (
              <>
                <div className="grid grid-cols-2 gap-3">
                  <div className="flex flex-col gap-1.5">
                    <Label htmlFor="pin-from">First day (Sydney time)</Label>
                    <Input
                      id="pin-from"
                      type="date"
                      value={startDate}
                      aria-invalid={datesInvalid}
                      aria-describedby={PIN_EFFECT_ID}
                      onChange={handleStart}
                    />
                  </div>
                  <div className="flex flex-col gap-1.5">
                    <Label htmlFor="pin-to">Last day (Sydney time)</Label>
                    <Input
                      id="pin-to"
                      type="date"
                      value={endDate}
                      min={startDate === '' ? undefined : startDate}
                      aria-invalid={datesInvalid}
                      aria-describedby={PIN_EFFECT_ID}
                      onChange={handleEnd}
                    />
                  </div>
                </div>
                <span
                  id={PIN_EFFECT_ID}
                  aria-live="polite"
                  className={datesInvalid ? 'text-destructive text-sm font-medium' : 'text-sm'}
                >
                  {effect}
                </span>
              </>
            )}
          </div>
        </div>
        {target.kind === 'live' && (
          <div className="border-border flex flex-col gap-1 border-t pt-4">
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                variant="outline"
                className="h-11"
                disabled={atMinimum || busy}
                onClick={merge}
              >
                Merge into another
              </Button>
              <Button
                type="button"
                variant="outline"
                className="h-11"
                disabled={atMinimum || busy}
                onClick={hide}
              >
                Hide from clients
              </Button>
            </div>
            {atMinimum && <span className="text-muted-foreground text-sm">{AT_MINIMUM_NOTE}</span>}
          </div>
        )}
        {formError !== null && (
          <p role="alert" className="text-destructive text-sm font-medium">
            {formError}
          </p>
        )}
        <DialogFooter>
          <Button type="button" variant="ghost" className="h-11" onClick={onClose}>
            Cancel
          </Button>
          <Button type="button" className="h-11" disabled={!canSave} onClick={save}>
            {busy && (
              <Loader2 className="animate-spin motion-reduce:animate-none" aria-hidden="true" />
            )}
            {busy ? 'Saving…' : words.save}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
