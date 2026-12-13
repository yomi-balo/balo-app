'use client';

import { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Undo2 } from 'lucide-react';
import * as Sentry from '@sentry/nextjs';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { ReasonField } from '../../_components/staff-reason-field';
import { putExpertBackAction } from '../_actions/put-expert-back';
import type { ExpertIdentityPageDto } from '../_lib/expert-identity-types';
import {
  UNEXPECTED_ERROR,
  agencyLabel,
  putBackRows,
  putBackToldLine,
} from '../_lib/expert-identity-view';
import { BusyButton, ChangeRows } from './identity-blocks';

interface PutBackFlowProps {
  dto: ExpertIdentityPageDto;
  onClose: () => void;
  /** Fired after the write committed; the workspace announces it and moves the phase on. */
  onDone: () => void;
  /** The profile changed under the page: the card closes and the workspace announces it. */
  onStale: (error: string) => void;
  onBusyChange: (busy: boolean) => void;
}

const REASON_ID = 'back-reason';

/**
 * The Put back flow: what changes, the audit reason, and the one write. The Server Action owns
 * every refusal; this component renders its result.
 */
export function PutBackFlow({
  dto,
  onClose,
  onDone,
  onStale,
  onBusyChange,
}: Readonly<PutBackFlowProps>): React.JSX.Element {
  const router = useRouter();
  const [reason, setReason] = useState('');
  const [reasonError, setReasonError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const agency = agencyLabel(dto);

  useEffect(() => {
    onBusyChange(busy);
  }, [busy, onBusyChange]);
  // The error sits beside the textarea; send focus there so it is announced and fixable.
  useEffect(() => {
    if (reasonError !== null) document.getElementById(REASON_ID)?.focus();
  }, [reasonError]);

  const handleReasonChange = useCallback((value: string): void => {
    setReason(value);
    setReasonError(null);
  }, []);

  const submit = useCallback(async (): Promise<void> => {
    setBusy(true);
    setFormError(null);
    try {
      const result = await putExpertBackAction({ expertProfileId: dto.expertProfileId, reason });
      if (result.success) {
        onDone();
        router.refresh();
      } else if (result.field === 'reason') {
        setReasonError(result.error);
      } else if (result.code === 'stale') {
        toast.error(result.error);
        onStale(result.error);
        router.refresh();
      } else {
        setFormError(result.error);
        toast.error(result.error);
      }
    } finally {
      setBusy(false);
    }
  }, [dto.expertProfileId, onDone, onStale, reason, router]);

  const handleSubmit = useCallback((): void => {
    if (busy) return;
    submit().catch((error: unknown) => {
      Sentry.captureException(error);
      setFormError(UNEXPECTED_ERROR);
      toast.error(UNEXPECTED_ERROR);
    });
  }, [busy, submit]);

  return (
    <div className="mt-4 flex flex-col gap-3.5">
      <ChangeRows rows={putBackRows(dto, dto.ownerEmail)} />
      <ReasonField
        id={REASON_ID}
        value={reason}
        onChange={handleReasonChange}
        error={reasonError}
        placeholder={`Who asked, and who at ${agency} agreed`}
        disabled={busy}
        autoFocus
      />
      {formError !== null && (
        <p role="alert" className="text-destructive text-xs font-medium">
          {formError}
        </p>
      )}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <span className="text-muted-foreground min-w-[220px] flex-1 text-xs">
          {putBackToldLine(dto.firstName, agency)}
        </span>
        <div className="ml-auto flex gap-1.5 max-[479px]:w-full max-[479px]:flex-col-reverse">
          <Button
            type="button"
            variant="ghost"
            onClick={onClose}
            disabled={busy}
            className="max-[479px]:h-11"
          >
            Cancel
          </Button>
          <BusyButton icon={Undo2} busy={busy} onClick={handleSubmit}>
            {`Put ${dto.firstName} back`}
          </BusyButton>
        </div>
      </div>
    </div>
  );
}
