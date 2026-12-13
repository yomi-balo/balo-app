'use client';

import { useCallback, useEffect, useState } from 'react';
import { ArrowLeftRight, Loader2 } from 'lucide-react';
import { useRouter } from 'next/navigation';
import * as Sentry from '@sentry/nextjs';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { ReasonField } from '../../_components/staff-reason-field';
import { transferPartyOwnershipAction } from '../_actions/transfer-party-ownership';
import type { OwnershipMemberDto, OwnershipPartyDto } from '../_lib/ownership-types';
import { firstName, transferChangeLines, whoIsToldLine } from '../_lib/ownership-view';

const UNEXPECTED_ERROR = 'Something went wrong. Check who the owner is before trying again.';
const REASON_PLACEHOLDER = 'Who asked, and how you confirmed they speak for the team';

interface TransferConfirmProps {
  party: Pick<OwnershipPartyDto, 'partyType' | 'partyId' | 'name'>;
  owner: OwnershipMemberDto;
  target: OwnershipMemberDto;
  members: readonly OwnershipMemberDto[];
  /** "Keep {owner} as owner": closes the panel without writing. */
  onKeep: () => void;
  /** The team changed under the page: the panel closes and the workspace announces the error. */
  onStale: (errorMessage: string) => void;
  /** Fired after a committed transfer with the status line to announce. */
  onDone: (statusMessage: string) => void;
}

/**
 * The inline confirmation under a chosen teammate: what changes for each person, the audit
 * reason, who will be told, and the one write. The Server Action owns every refusal; this panel
 * renders its result.
 */
export function TransferConfirm({
  party,
  owner,
  target,
  members,
  onKeep,
  onStale,
  onDone,
}: Readonly<TransferConfirmProps>): React.JSX.Element {
  const router = useRouter();
  const [reason, setReason] = useState('');
  const [reasonError, setReasonError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const reasonId = `transfer-reason-${target.userId}`;

  // The error sits beside the textarea; send focus there so it is announced and fixable.
  useEffect(() => {
    if (reasonError !== null) document.getElementById(reasonId)?.focus();
  }, [reasonError, reasonId]);

  const handleReasonChange = useCallback((value: string): void => {
    setReason(value);
    setReasonError(null);
  }, []);

  const submit = useCallback(async (): Promise<void> => {
    setBusy(true);
    setFormError(null);
    try {
      const result = await transferPartyOwnershipAction({
        partyType: party.partyType,
        partyId: party.partyId,
        fromUserId: owner.userId,
        toUserId: target.userId,
        reason,
      });
      if (result.success) {
        toast.success(result.message);
        onDone(result.statusMessage);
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
  }, [
    party.partyType,
    party.partyId,
    owner.userId,
    target.userId,
    reason,
    onDone,
    onStale,
    router,
  ]);

  const handleSubmit = useCallback((): void => {
    if (busy) return;
    submit().catch((error: unknown) => {
      Sentry.captureException(error);
      setFormError(UNEXPECTED_ERROR);
      toast.error(UNEXPECTED_ERROR);
    });
  }, [busy, submit]);

  return (
    <div
      role="group"
      aria-label={`Transfer ownership to ${target.name}`}
      className="border-primary/25 bg-primary/5 mt-3 flex flex-col gap-3.5 rounded-xl border px-4 py-3.5 sm:ml-12"
    >
      <p className="text-foreground text-sm font-semibold">
        {`Transfer ownership of ${party.name} to ${target.name}?`}
      </p>
      <dl className="grid gap-2.5">
        {transferChangeLines(party.partyType, owner, target).map(([term, detail]) => (
          <div key={term} className="grid gap-0.5 sm:grid-cols-[148px_1fr] sm:gap-4">
            <dt className="text-muted-foreground text-[13px]">{term}</dt>
            <dd className="text-foreground text-[13px] leading-relaxed [overflow-wrap:anywhere]">
              {detail}
            </dd>
          </div>
        ))}
      </dl>
      <p className="text-muted-foreground text-xs leading-normal">
        An owner can’t leave or be removed. Moving ownership again takes another transfer here.
      </p>
      <ReasonField
        id={reasonId}
        value={reason}
        onChange={handleReasonChange}
        error={reasonError}
        placeholder={REASON_PLACEHOLDER}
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
          {whoIsToldLine(party.name, owner, target, members)}
        </span>
        <div className="ml-auto flex gap-1.5 max-[479px]:w-full max-[479px]:flex-col-reverse">
          <Button
            type="button"
            variant="ghost"
            onClick={onKeep}
            disabled={busy}
            className="max-[479px]:h-11"
          >
            {`Keep ${firstName(owner.name)} as owner`}
          </Button>
          <Button
            type="button"
            onClick={handleSubmit}
            aria-disabled={busy}
            className="gap-1.5 aria-disabled:pointer-events-none aria-disabled:opacity-50 max-[479px]:h-11"
          >
            {busy ? (
              <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <ArrowLeftRight className="size-3.5" aria-hidden="true" />
            )}
            Transfer ownership
          </Button>
        </div>
      </div>
    </div>
  );
}
