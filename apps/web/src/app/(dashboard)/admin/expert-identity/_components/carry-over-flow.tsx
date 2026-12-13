'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { ArrowLeftRight, Search } from 'lucide-react';
import * as Sentry from '@sentry/nextjs';
import { toast } from 'sonner';
import { InfoNote } from '@/components/balo/section/section-states';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { ReasonField } from '../../_components/staff-reason-field';
import { carryProfileOverAction } from '../_actions/carry-profile-over';
import { findCarryTargetAction } from '../_actions/find-carry-target';
import type {
  CarryProfileOverActionResult,
  CarryStop,
  ExpertIdentityPageDto,
  FoundAccountDto,
} from '../_lib/expert-identity-types';
import {
  EMAIL_FORMAT_ERROR,
  UNEXPECTED_ERROR,
  agencyLabel,
  carryRows,
  carryToldLine,
  foundHint,
  foundMeta,
  isPlausibleEmail,
  namesDiffer,
  stopCopy,
} from '../_lib/expert-identity-view';
import { Attention, BusyButton, ChangeRows } from './identity-blocks';

/** The successful results of the carry write: the profile moved, with or without its agency. */
export type CarryDone = Extract<CarryProfileOverActionResult, { success: true }>;

interface CarryOverFlowProps {
  dto: ExpertIdentityPageDto;
  onClose: () => void;
  /** Fired after the write committed; the workspace announces it and moves the phase on. */
  onDone: (done: CarryDone) => void;
  /** The profile changed under the page: the card closes and the workspace announces it. */
  onStale: (error: string) => void;
  onBusyChange: (busy: boolean) => void;
}

type Lookup =
  | { kind: 'found'; account: FoundAccountDto }
  | { kind: 'stopped'; stop: CarryStop; email: string };

const REASON_PLACEHOLDER = 'Who asked, and how you confirmed it is the same person';
const DRAFT_NOTE =
  'This account started an expert application and left it as a draft. The draft is discarded when the profile moves.';
const EMAIL_ID = 'carry-email';
const HINT_ID = 'carry-email-hint';
const ERROR_ID = 'carry-email-error';

function initialsOf(name: string): string {
  return name
    .split(' ')
    .map((part) => part[0])
    .filter(Boolean)
    .join('')
    .slice(0, 2)
    .toUpperCase();
}

function StopAttention({
  stop,
  dto,
  email,
}: Readonly<{ stop: CarryStop; dto: ExpertIdentityPageDto; email: string }>): React.JSX.Element {
  const { title, body } = stopCopy(stop, {
    first: dto.firstName,
    agency: agencyLabel(dto),
    email,
    putBackAvailable: dto.putBack === 'available',
  });
  return (
    <Attention title={title}>
      <p>{body}</p>
    </Attention>
  );
}

interface FoundPanelProps {
  dto: ExpertIdentityPageDto;
  account: FoundAccountDto;
  reason: string;
  reasonError: string | null;
  formError: string | null;
  writeStop: CarryStop | null;
  busy: boolean;
  onReasonChange: (value: string) => void;
  onCancel: () => void;
  onSubmit: () => void;
}

function FoundPanel({
  dto,
  account,
  reason,
  reasonError,
  formError,
  writeStop,
  busy,
  onReasonChange,
  onCancel,
  onSubmit,
}: Readonly<FoundPanelProps>): React.JSX.Element {
  return (
    <div className="border-border mt-4 flex flex-col gap-3.5 border-t pt-4">
      <div className="flex flex-wrap items-start gap-3">
        <span
          aria-hidden="true"
          className="bg-muted text-muted-foreground flex size-9 flex-none items-center justify-center rounded-full text-xs font-semibold"
        >
          {initialsOf(account.accountName)}
        </span>
        <div className="min-w-0 flex-1 basis-48">
          <div className="text-foreground flex flex-wrap items-center gap-2 text-sm font-semibold">
            <span className="[overflow-wrap:anywhere]">{account.accountName}</span>
            <Badge variant="outline" className="bg-muted text-muted-foreground">
              Account found
            </Badge>
          </div>
          <p className="text-muted-foreground mt-0.5 text-xs [overflow-wrap:anywhere]">
            {foundMeta(account)}
          </p>
        </div>
      </div>
      {namesDiffer(account.accountName, dto.name) && (
        <Attention title={`The name on this account is ${account.accountName}`}>
          <p>{`The profile belongs to ${dto.name}. Check you have the right person before you carry it over.`}</p>
        </Attention>
      )}
      {account.draftWillBeDiscarded && <InfoNote>{DRAFT_NOTE}</InfoNote>}
      <ChangeRows rows={carryRows(dto, account, dto.ownerEmail)} />
      <ReasonField
        id="carry-reason"
        value={reason}
        onChange={onReasonChange}
        error={reasonError}
        placeholder={REASON_PLACEHOLDER}
        disabled={busy}
      />
      {writeStop !== null && (
        <div role="alert">
          <StopAttention stop={writeStop} dto={dto} email={account.email} />
        </div>
      )}
      {writeStop === null && formError !== null && (
        <p role="alert" className="text-destructive text-xs font-medium">
          {formError}
        </p>
      )}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <span className="text-muted-foreground min-w-[220px] flex-1 text-xs">
          {carryToldLine(dto, account.landing)}
        </span>
        <div className="ml-auto flex gap-1.5 max-[479px]:w-full max-[479px]:flex-col-reverse">
          <Button
            type="button"
            variant="ghost"
            onClick={onCancel}
            disabled={busy}
            className="max-[479px]:h-11"
          >
            Cancel
          </Button>
          <BusyButton icon={ArrowLeftRight} busy={busy} onClick={onSubmit}>
            Carry profile over
          </BusyButton>
        </div>
      </div>
    </div>
  );
}

/**
 * The Carry over flow: Find account (read-only, same decision as the write), what would change,
 * the audit reason, and the one write. The Server Actions own every refusal; this component
 * renders their results and never decides one itself.
 */
export function CarryOverFlow({
  dto,
  onClose,
  onDone,
  onStale,
  onBusyChange,
}: Readonly<CarryOverFlowProps>): React.JSX.Element {
  const router = useRouter();
  const inputRef = useRef<HTMLInputElement>(null);
  const [email, setEmail] = useState('');
  const [emailError, setEmailError] = useState<string | null>(null);
  const [lookup, setLookup] = useState<Lookup | null>(null);
  const [finding, setFinding] = useState(false);
  const [reason, setReason] = useState('');
  const [reasonError, setReasonError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [writeStop, setWriteStop] = useState<CarryStop | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);
  useEffect(() => {
    onBusyChange(finding || busy);
  }, [finding, busy, onBusyChange]);
  // The error sits beside the textarea; send focus there so it is announced and fixable.
  useEffect(() => {
    if (reasonError !== null) document.getElementById('carry-reason')?.focus();
  }, [reasonError]);

  const reportUnexpected = useCallback((error: unknown): void => {
    Sentry.captureException(error);
    setFormError(UNEXPECTED_ERROR);
    toast.error(UNEXPECTED_ERROR);
  }, []);

  const find = useCallback(async (): Promise<void> => {
    const trimmed = email.trim();
    if (!isPlausibleEmail(trimmed)) {
      setEmailError(EMAIL_FORMAT_ERROR);
      return;
    }
    setEmailError(null);
    setLookup(null);
    setFinding(true);
    try {
      const result = await findCarryTargetAction({
        expertProfileId: dto.expertProfileId,
        email: trimmed,
      });
      if (!result.success) {
        if (result.code === 'stale') {
          toast.error(result.error);
          onStale(result.error);
          router.refresh();
        } else {
          setEmailError(result.error);
        }
      } else if (result.kind === 'found') {
        setLookup({ kind: 'found', account: result.account });
      } else {
        setLookup({ kind: 'stopped', stop: result.stop, email: trimmed });
      }
    } finally {
      setFinding(false);
    }
  }, [dto.expertProfileId, email, onStale, router]);

  const handleFind = useCallback((): void => {
    if (finding || busy) return;
    find().catch((error: unknown) => {
      Sentry.captureException(error);
      setEmailError(UNEXPECTED_ERROR);
    });
  }, [busy, find, finding]);

  const handleEmailChange = useCallback((event: React.ChangeEvent<HTMLInputElement>): void => {
    setEmail(event.target.value);
    setEmailError(null);
    setLookup(null);
    setWriteStop(null);
  }, []);

  const handleEmailKeyDown = useCallback(
    (event: React.KeyboardEvent<HTMLInputElement>): void => {
      if (event.key !== 'Enter') return;
      event.preventDefault();
      handleFind();
    },
    [handleFind]
  );

  const handleReasonChange = useCallback((value: string): void => {
    setReason(value);
    setReasonError(null);
  }, []);

  const submit = useCallback(
    async (account: FoundAccountDto): Promise<void> => {
      setBusy(true);
      setFormError(null);
      setWriteStop(null);
      try {
        const result = await carryProfileOverAction({
          expertProfileId: dto.expertProfileId,
          toUserId: account.userId,
          reason,
        });
        if (result.success) {
          onDone(result);
          router.refresh();
        } else if (result.field === 'reason') {
          setReasonError(result.error);
        } else if (result.code === 'stale') {
          toast.error(result.error);
          onStale(result.error);
          router.refresh();
        } else {
          setFormError(result.error);
          setWriteStop(result.stop ?? null);
          toast.error(result.error);
        }
      } finally {
        setBusy(false);
      }
    },
    [dto.expertProfileId, onDone, onStale, reason, router]
  );

  const handleSubmit = useCallback((): void => {
    if (busy || lookup?.kind !== 'found') return;
    submit(lookup.account).catch(reportUnexpected);
  }, [busy, lookup, reportUnexpected, submit]);

  const found = lookup?.kind === 'found' ? lookup.account : null;
  const describedBy = emailError === null ? HINT_ID : `${HINT_ID} ${ERROR_ID}`;
  let status = '';
  if (lookup !== null) {
    status = found === null ? 'No usable account' : `Account found: ${found.accountName}`;
  }

  return (
    <div className="mt-4 flex flex-col gap-3">
      <div className="space-y-1.5">
        <Label htmlFor={EMAIL_ID} className="text-muted-foreground text-xs font-semibold">
          {`Email on ${dto.firstName}’s own account`}
        </Label>
        <div className="flex flex-wrap gap-2">
          <Input
            ref={inputRef}
            id={EMAIL_ID}
            type="email"
            autoComplete="off"
            spellCheck={false}
            value={email}
            readOnly={finding || busy}
            aria-busy={finding}
            aria-invalid={emailError !== null}
            aria-describedby={describedBy}
            onChange={handleEmailChange}
            onKeyDown={handleEmailKeyDown}
            className="min-w-[220px] flex-1"
          />
          <BusyButton
            variant="outline"
            icon={Search}
            busy={finding}
            disabled={busy}
            onClick={handleFind}
          >
            Find account
          </BusyButton>
        </div>
        <p id={HINT_ID} className="text-muted-foreground text-xs">
          {foundHint(dto.firstName)}
        </p>
        {emailError !== null && (
          <p id={ERROR_ID} role="alert" className="text-destructive text-xs font-medium">
            {emailError}
          </p>
        )}
      </div>

      <p className="sr-only" role="status">
        {status}
      </p>

      {lookup?.kind === 'stopped' && (
        <div className="border-border border-t pt-4">
          <StopAttention stop={lookup.stop} dto={dto} email={lookup.email} />
        </div>
      )}
      {found !== null && (
        <FoundPanel
          dto={dto}
          account={found}
          reason={reason}
          reasonError={reasonError}
          formError={formError}
          writeStop={writeStop}
          busy={busy}
          onReasonChange={handleReasonChange}
          onCancel={onClose}
          onSubmit={handleSubmit}
        />
      )}
      {found === null && (
        <div>
          <Button
            type="button"
            variant="ghost"
            onClick={onClose}
            disabled={finding}
            className="max-[479px]:h-11"
          >
            Cancel
          </Button>
        </div>
      )}
    </div>
  );
}
