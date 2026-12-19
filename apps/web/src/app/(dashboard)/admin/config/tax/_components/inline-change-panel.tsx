'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { useRouter } from 'next/navigation';
import * as Sentry from '@sentry/nextjs';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { ReasonField } from '../../../_components/staff-reason-field';
import { REASON_REQUIRED_ERROR } from '../../../_lib/staff-action-copy';
import type { TaxConfigActionResult } from '../_lib/tax-config-types';

const UNEXPECTED_ERROR = 'Something went wrong. Check the page before trying again.';
const FIELD_SELECTOR = 'input, textarea, [role="combobox"]';
const DEFAULT_FOOT = 'Applies to new sales only. Anything already locked keeps its tax.';

interface InlineChangePanelProps {
  id: string;
  title: string;
  /** A callout shown above the fields (the "invoices will be held" warning). */
  warn?: React.ReactNode;
  children?: React.ReactNode;
  confirmLabel: string;
  placeholder: string;
  /** The fine print left of the buttons; `null` hides it. */
  foot?: string | null;
  /** The panel's own field check. Returns `true` when the fields are valid. */
  validate?: () => boolean;
  /** Runs the write. The form closure may read `result.field` to show its own field error. */
  submit: (reason: string) => Promise<TaxConfigActionResult>;
  onCancel: () => void;
  onDone: (message: string) => void;
}

/**
 * The inline panel every staff write on this page goes through: what changes, the reason, one
 * save. A blank reason is refused locally; everything else is the Server Action's result.
 */
export function InlineChangePanel({
  id,
  title,
  warn,
  children,
  confirmLabel,
  placeholder,
  foot = DEFAULT_FOOT,
  validate,
  submit,
  onCancel,
  onDone,
}: Readonly<InlineChangePanelProps>): React.JSX.Element {
  const router = useRouter();
  const [reason, setReason] = useState('');
  const [reasonError, setReasonError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [focusInvalid, setFocusInvalid] = useState(0);
  const containerRef = useRef<HTMLDivElement>(null);
  const mountedRef = useRef(false);

  // Land on the first field (the reason when the panel has none) so a keyboard user can type.
  useEffect(() => {
    mountedRef.current = true;
    containerRef.current?.querySelector<HTMLElement>(FIELD_SELECTOR)?.focus();
    return () => {
      mountedRef.current = false;
    };
  }, []);

  // After a failed check, move focus to the first field that now shows an error.
  useEffect(() => {
    if (focusInvalid > 0) {
      containerRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
    }
  }, [focusInvalid]);

  const handleReasonChange = useCallback((value: string): void => {
    setReason(value);
    setReasonError(null);
  }, []);

  const run = useCallback(async (): Promise<void> => {
    const fieldsValid = validate ? validate() : true;
    const trimmed = reason.trim();
    if (trimmed === '') setReasonError(REASON_REQUIRED_ERROR);
    if (!fieldsValid || trimmed === '') {
      setFocusInvalid((count) => count + 1);
      return;
    }

    setBusy(true);
    setFormError(null);
    try {
      const result = await submit(trimmed);
      if (result.success) {
        toast.success(result.message);
        // The user may have opened another panel while this saved; only close our own.
        if (mountedRef.current) onDone(result.message);
        router.refresh();
      } else if (result.field === 'reason') {
        setReasonError(result.error);
        setFocusInvalid((count) => count + 1);
      } else if (result.field === undefined) {
        setFormError(result.error);
        toast.error(result.error);
        if (result.code === 'not_found') router.refresh();
      } else {
        setFocusInvalid((count) => count + 1);
      }
    } finally {
      setBusy(false);
    }
  }, [validate, reason, submit, onDone, router]);

  const handleConfirm = useCallback((): void => {
    run().catch((error: unknown) => {
      Sentry.captureException(error);
      toast.error(UNEXPECTED_ERROR);
    });
  }, [run]);

  return (
    <div
      ref={containerRef}
      role="group"
      aria-label={title}
      className="border-primary/20 bg-primary/5 mt-3 flex flex-col gap-3 rounded-xl border px-4 py-3.5 sm:ml-12"
    >
      <p className="text-foreground text-sm font-semibold">{title}</p>
      {warn}
      {children}
      <ReasonField
        id={`${id}-reason`}
        value={reason}
        onChange={handleReasonChange}
        error={reasonError}
        placeholder={placeholder}
        disabled={busy}
      />
      {formError !== null && (
        <p role="alert" className="text-destructive text-xs font-medium">
          {formError}
        </p>
      )}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <span className="text-muted-foreground text-xs">{foot}</span>
        <div className="flex gap-1.5">
          <Button type="button" variant="ghost" size="sm" onClick={onCancel} disabled={busy}>
            Cancel
          </Button>
          <Button
            type="button"
            size="sm"
            onClick={handleConfirm}
            disabled={busy}
            className="gap-1.5"
          >
            {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />}
            {confirmLabel}
          </Button>
        </div>
      </div>
    </div>
  );
}
