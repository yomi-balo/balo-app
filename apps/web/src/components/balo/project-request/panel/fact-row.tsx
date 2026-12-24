'use client';

import { useId, useState } from 'react';
import { InputFloating } from '@/components/enhanced/input-floating';
import { Button } from '@/components/ui/button';
import { MAX_TIMELINE_LENGTH } from '@/lib/project-request/actions/schemas';
import { cn } from '@/lib/utils';
import { AssumedBadge } from '../assumed-badge';
import type { FactOption } from './brief-refine';
import { REFINE_COPY } from './constants';

interface OptionButtonsProps {
  options: readonly FactOption[];
  selectedValue: string | null;
  onPick: (value: string) => void;
  /** Adds "Type your own" and its input: the deadline only. */
  onCustom?: (text: string) => void;
  /** The text a custom answer starts from. */
  customInitial?: string;
}

/**
 * The answer buttons for one fact (and the quick question about it): each a 44px target that
 * wraps at 375px. `aria-pressed` marks the current answer. The deadline also offers a typed one.
 */
export function OptionButtons({
  options,
  selectedValue,
  onPick,
  onCustom,
  customInitial = '',
}: Readonly<OptionButtonsProps>): React.JSX.Element {
  const [typing, setTyping] = useState(false);
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2">
        {options.map((option) => {
          const selected = option.value === selectedValue;
          return (
            <button
              key={option.value}
              type="button"
              aria-pressed={selected}
              onClick={() => onPick(option.value)}
              className={cn(
                'focus-visible:ring-ring min-h-11 min-w-0 rounded-lg border px-3 text-sm font-medium transition-colors focus-visible:ring-2 focus-visible:outline-none',
                selected
                  ? 'border-primary bg-primary/5 text-primary'
                  : 'border-border bg-card text-foreground hover:bg-muted'
              )}
            >
              {option.label}
            </button>
          );
        })}
        {onCustom !== undefined && (
          <button
            type="button"
            aria-pressed={typing}
            onClick={() => setTyping((open) => !open)}
            className={cn(
              'focus-visible:ring-ring min-h-11 min-w-0 rounded-lg border px-3 text-sm font-medium transition-colors focus-visible:ring-2 focus-visible:outline-none',
              typing
                ? 'border-primary bg-primary/5 text-primary'
                : 'border-border bg-card text-foreground hover:bg-muted'
            )}
          >
            {REFINE_COPY.typeYourOwn}
          </button>
        )}
      </div>
      {onCustom !== undefined && typing && (
        <CustomAnswer initial={customInitial} onSave={onCustom} />
      )}
    </div>
  );
}

function CustomAnswer({
  initial,
  onSave,
}: Readonly<{ initial: string; onSave: (text: string) => void }>): React.JSX.Element {
  const [text, setText] = useState(initial);
  const canSave = text.trim() !== '';
  return (
    <form
      className="flex flex-wrap items-center gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        if (canSave) onSave(text.trim());
      }}
    >
      <div className="min-w-0 flex-1 basis-48">
        <InputFloating
          label={REFINE_COPY.customDeadlineLabel}
          value={text}
          maxLength={MAX_TIMELINE_LENGTH}
          onChange={(event) => setText(event.target.value)}
        />
      </div>
      <Button type="submit" disabled={!canSave} className="min-h-11">
        {REFINE_COPY.save}
      </Button>
    </form>
  );
}

interface FactRowProps {
  label: string;
  /** What the fact reads as, or `null` when it has no value yet. */
  valueLabel: string | null;
  /** True when Balo's guess is on screen and the client has not confirmed it. */
  assumed: boolean;
  open: boolean;
  onToggle: () => void;
  /** The answers, shown in place while the row is open. */
  children: React.ReactNode;
}

/**
 * One line of the brief: a name, its value (or "Not given yet"), the Assumed tag, and a
 * Change / Add control that opens its answers in place. The control is a real button with
 * `aria-expanded`, so it works from the keyboard.
 */
export function FactRow({
  label,
  valueLabel,
  assumed,
  open,
  onToggle,
  children,
}: Readonly<FactRowProps>): React.JSX.Element {
  const panelId = useId();
  let action: string = valueLabel === null ? REFINE_COPY.add : REFINE_COPY.change;
  if (open) action = REFINE_COPY.close;
  return (
    <div>
      <div className="grid grid-cols-[minmax(0,6.5rem)_minmax(0,1fr)_auto] items-start gap-x-3 sm:grid-cols-[9rem_minmax(0,1fr)_auto]">
        <span className="text-muted-foreground pt-3 text-sm">{label}</span>
        <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 pt-3 text-sm">
          <span
            className={cn(
              'min-w-0 break-words',
              valueLabel === null ? 'text-muted-foreground' : 'text-foreground font-medium'
            )}
          >
            {valueLabel ?? REFINE_COPY.notAnswered}
          </span>
          {assumed && <AssumedBadge />}
        </span>
        <button
          type="button"
          aria-expanded={open}
          aria-controls={panelId}
          aria-label={`${action} ${label}`}
          onClick={onToggle}
          className="text-primary hover:text-primary/80 focus-visible:ring-ring min-h-11 rounded-md px-2 text-sm font-semibold focus-visible:ring-2 focus-visible:outline-none"
        >
          {action}
        </button>
      </div>
      {open && (
        <div id={panelId} className="pb-3">
          {children}
        </div>
      )}
    </div>
  );
}
