'use client';

import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Loader2 } from 'lucide-react';
import { BaloCard } from '@/components/balo/card/balo-card';
import { Button, buttonVariants } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { CompanyCountrySelect } from '@/components/balo/company/company-country-select';
import { clearEntryPointDraft } from '@/components/balo/project-request/panel/use-project-draft';
import type { ClientSetupDomainCheck } from '@/lib/client-setup/classify-domain';
import type { ClientSetupInput } from '@/lib/client-setup/schema';
import { cn } from '@/lib/utils';
import { checkClientSetupDomainAction } from '../_actions/check-client-domain';
import { DomainCheckCallout } from './domain-check-callout';

/** Feedback while the panel chunk downloads: the first press of Continue must not look dead. */
export function PanelLoading(): React.JSX.Element {
  return (
    <output
      aria-busy="true"
      className="bg-background/70 fixed inset-0 z-50 flex items-center justify-center gap-2 text-sm font-medium backdrop-blur-sm"
    >
      <Loader2 className="size-4 animate-spin" aria-hidden="true" />
      Opening the brief…
    </output>
  );
}

/**
 * Lazy, `ssr: false` (precedent `new-request-button.tsx`): Tiptap and the whole panel tree stay
 * out of this page's bundle until staff first press "Continue to the brief".
 */
const ProjectRequestPanel = dynamic(
  () => import('@/components/balo/project-request/panel').then((m) => m.ProjectRequestPanel),
  { ssr: false, loading: PanelLoading }
);

export interface StaffOption {
  id: string;
  name: string;
}

interface ClientSetupScreenProps {
  staff: readonly StaffOption[];
  /** True only for a holder of `ASSIGN_ANY_REQUEST_OWNER`; otherwise the owner field is locked. */
  canChooseOwner: boolean;
  actorUserId: string;
}

type CheckState =
  | { status: 'idle' }
  | { status: 'checking'; email: string }
  | { status: 'error'; email: string }
  | { status: 'done'; email: string; check: ClientSetupDomainCheck };

const UNASSIGNED = '';
const COUNTRY_BLOCKED_REASON = "Choose the company's country to continue.";
const WHITESPACE = /\s/;
const FIELD_CLASS = 'flex flex-col gap-1.5';
const TEXT_ACTION_CLASS =
  'text-primary focus-visible:ring-ring inline-flex min-h-11 items-center rounded-md px-1 text-sm font-medium underline-offset-4 hover:underline focus-visible:ring-2 focus-visible:outline-none';
const SELECT_CLASS =
  'border-input h-9 w-full rounded-md border bg-[var(--input-bg)] px-3 py-1 text-base shadow-xs outline-none focus-visible:border-ring focus-visible:ring-ring/50 focus-visible:ring-[3px] disabled:cursor-not-allowed disabled:opacity-50 md:text-sm';

function RequiredMark(): React.JSX.Element {
  return (
    <span aria-hidden="true" className="text-destructive">
      {' '}
      *
    </span>
  );
}

function normaliseEmail(value: string): string {
  return value.trim().toLowerCase();
}

/**
 * A deliberately loose shape test, linear and regex-free: it only decides whether the check is
 * worth a round trip. The server's zod email check is the real validation.
 */
function looksLikeEmail(value: string): boolean {
  if (WHITESPACE.test(value)) return false;
  const at = value.indexOf('@');
  if (at < 1 || at !== value.lastIndexOf('@')) return false;
  const domain = value.slice(at + 1);
  const dot = domain.lastIndexOf('.');
  return dot > 0 && dot < domain.length - 1;
}

interface CompanyFieldProps {
  id: string;
  value: string;
  /** True when Balo already set the company up: the name is the existing one and read-only. */
  locked: boolean;
  onChange: (value: string) => void;
}

function CompanyField({
  id,
  value,
  locked,
  onChange,
}: Readonly<CompanyFieldProps>): React.JSX.Element {
  const hintId = `${id}-hint`;
  return (
    <div className={FIELD_CLASS}>
      <Label htmlFor={id}>
        Company name
        <RequiredMark />
      </Label>
      <Input
        id={id}
        value={value}
        readOnly={locked}
        required
        aria-required="true"
        aria-describedby={locked ? hintId : undefined}
        maxLength={120}
        autoComplete="organization"
        onChange={(event) => onChange(event.target.value)}
      />
      {locked ? (
        <p id={hintId} className="text-muted-foreground text-xs">
          Balo already set this company up, so its name is fixed.
        </p>
      ) : null}
    </div>
  );
}

/** An unclaimed company that already has a country keeps it; staff are not asked again. */
function hasCountryOnFile(check: ClientSetupDomainCheck | null): boolean {
  return check?.state === 'unclaimed' && check.countryCode !== null;
}

/** The country in the setup payload: null when the field is hidden or still empty. */
function countryToSend(hidden: boolean, code: string): string | null {
  return hidden || code === '' ? null : code;
}

interface CountryFieldProps {
  id: string;
  value: string;
  onChange: (value: string) => void;
  /** True when the empty country is what is blocking Continue. */
  invalid: boolean;
  blockedReasonId: string;
}

function CountryField({
  id,
  value,
  onChange,
  invalid,
  blockedReasonId,
}: Readonly<CountryFieldProps>): React.JSX.Element {
  return (
    <div className={FIELD_CLASS}>
      <Label htmlFor={id}>
        Company country
        <RequiredMark />
      </Label>
      <CompanyCountrySelect
        id={id}
        value={value}
        onValueChange={onChange}
        invalid={invalid}
        required
        aria-describedby={invalid ? blockedReasonId : undefined}
      />
      <p className="text-muted-foreground text-xs">Used to work out tax on their invoices.</p>
    </div>
  );
}

interface OwnerFieldProps {
  id: string;
  staff: readonly StaffOption[];
  canChooseOwner: boolean;
  ownerId: string;
  onChange: (value: string) => void;
}

function OwnerField({
  id,
  staff,
  canChooseOwner,
  ownerId,
  onChange,
}: Readonly<OwnerFieldProps>): React.JSX.Element {
  const hintId = `${id}-hint`;
  return (
    <div className={FIELD_CLASS}>
      <Label htmlFor={id}>Balo owner</Label>
      <select
        id={id}
        className={SELECT_CLASS}
        value={canChooseOwner ? ownerId : UNASSIGNED}
        disabled={!canChooseOwner}
        aria-describedby={canChooseOwner ? undefined : hintId}
        onChange={(event) => onChange(event.target.value)}
      >
        <option value={UNASSIGNED}>Unassigned</option>
        {canChooseOwner
          ? staff.map((person) => (
              <option key={person.id} value={person.id}>
                {person.name}
              </option>
            ))
          : null}
      </select>
      {canChooseOwner ? null : (
        <p id={hintId} className="text-muted-foreground text-xs">
          Only staff who can assign request owners can choose one.
        </p>
      )}
    </div>
  );
}

interface BlockedReasonInput {
  companyName: string;
  firstName: string;
  lastName: string;
  email: string;
  /** True when the country field is on screen and still empty. */
  countryMissing: boolean;
  status: CheckState['status'];
  check: ClientSetupDomainCheck | null;
}

/** Why Continue is disabled, in one short line; null when it can be pressed. */
function continueBlockedReason(input: Readonly<BlockedReasonInput>): string | null {
  if (input.companyName.trim() === '') return 'Add the company name to continue.';
  if (input.countryMissing) return COUNTRY_BLOCKED_REASON;
  if (input.firstName.trim() === '' || input.lastName.trim() === '') {
    return "Add the contact's first and last name to continue.";
  }
  if (!looksLikeEmail(input.email)) return "Enter the contact's work email to continue.";
  if (input.status === 'checking') return 'Checking the domain…';
  if (input.status === 'error') return 'Retry the domain check to continue.';
  if (input.check?.state === 'on_balo') {
    return "This domain is already on Balo, so this form can't continue.";
  }
  return null;
}

/**
 * BAL-693 — screen 1 of `proposal-before-signup.jsx`: staff name the company, its contact and the
 * Balo owner, see what is already on Balo for that email's domain, then continue to the brief.
 * Nothing is saved here. "Continue to the brief" mounts the request panel in raise mode, and its one
 * submit is what creates the company, domain, owner invite and request.
 */
export function ClientSetupScreen({
  staff,
  canChooseOwner,
  actorUserId,
}: Readonly<ClientSetupScreenProps>): React.JSX.Element {
  const router = useRouter();
  const ids = useId();
  const [companyName, setCompanyName] = useState('');
  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');
  const [jobTitle, setJobTitle] = useState('');
  const [email, setEmail] = useState('');
  const [countryCode, setCountryCode] = useState('');
  const [ownerId, setOwnerId] = useState<string>(
    canChooseOwner && staff.some((person) => person.id === actorUserId) ? actorUserId : UNASSIGNED
  );
  const [checkState, setCheckState] = useState<CheckState>({ status: 'idle' });
  const [panelMounted, setPanelMounted] = useState(false);
  const [panelOpen, setPanelOpen] = useState(false);
  // Bumped whenever the brief is discarded, so the mounted panel re-reads the (now empty) draft.
  const [panelGeneration, setPanelGeneration] = useState(0);
  const latestCheckRef = useRef('');
  // Which client (email + company) the saved `admin_raise` brief was opened for; null before the first open.
  const draftOwnerRef = useRef<string | null>(null);

  // A new setup starts with a blank brief: the previous raise's draft is cleared on arrival.
  useEffect(() => {
    clearEntryPointDraft('admin_raise');
  }, []);

  const normalisedEmail = normaliseEmail(email);
  // A result only counts for the address it was run for; edit the address and it goes stale.
  const current: CheckState =
    checkState.status !== 'idle' && checkState.email === normalisedEmail
      ? checkState
      : { status: 'idle' };
  const check = current.status === 'done' ? current.check : null;
  const unclaimedName = check?.state === 'unclaimed' ? check.companyName : null;
  const shownCompanyName = unclaimedName ?? companyName;
  // An unclaimed company that already has a country keeps it: the field is only for a new company
  // or one with none, and the server fills a NULL and never overwrites.
  const countryHidden = hasCountryOnFile(check);

  const runCheck = useCallback((target: string): void => {
    latestCheckRef.current = target;
    setCheckState({ status: 'checking', email: target });
    checkClientSetupDomainAction({ email: target })
      .then((result) => {
        // A slower, older answer must never overwrite the one for the address now in the field.
        if (latestCheckRef.current !== target) return;
        setCheckState(
          result.ok
            ? { status: 'done', email: target, check: result.check }
            : { status: 'error', email: target }
        );
      })
      .catch(() => {
        if (latestCheckRef.current !== target) return;
        setCheckState({ status: 'error', email: target });
      });
  }, []);

  const handleEmailBlur = useCallback((): void => {
    if (!looksLikeEmail(normalisedEmail)) return;
    if (checkState.status !== 'idle' && checkState.email === normalisedEmail) return;
    runCheck(normalisedEmail);
  }, [checkState, normalisedEmail, runCheck]);

  const handleRetry = useCallback((): void => {
    runCheck(normalisedEmail);
  }, [normalisedEmail, runCheck]);

  const blockedReason = continueBlockedReason({
    companyName: shownCompanyName,
    firstName,
    lastName,
    email: normalisedEmail,
    countryMissing: !countryHidden && countryCode === '',
    status: current.status,
    check,
  });
  // An idle check is not a block: pressing Continue then runs the check itself.
  const canOpenBrief = blockedReason === null && check !== null;

  const raiseFor = useMemo(() => {
    const setup: ClientSetupInput = {
      companyName: shownCompanyName.trim(),
      contactFirstName: firstName.trim(),
      contactLastName: lastName.trim(),
      contactJobTitle: jobTitle.trim(),
      contactEmail: normalisedEmail,
      countryCode: countryToSend(countryHidden, countryCode),
      baloOwnerUserId: canChooseOwner && ownerId !== UNASSIGNED ? ownerId : null,
    };
    return {
      setup,
      companyName: setup.companyName,
      contactName: `${setup.contactFirstName} ${setup.contactLastName}`,
    };
  }, [
    shownCompanyName,
    firstName,
    lastName,
    jobTitle,
    normalisedEmail,
    countryHidden,
    countryCode,
    canChooseOwner,
    ownerId,
  ]);

  const handleSubmit = useCallback(
    (event: React.SyntheticEvent<HTMLFormElement>): void => {
      event.preventDefault();
      if (blockedReason !== null) return;
      if (current.status === 'idle') {
        runCheck(normalisedEmail);
        return;
      }
      if (!canOpenBrief) return;
      // One brief belongs to one client: a different email or company starts from a blank draft.
      const draftOwner = `${normalisedEmail}|${shownCompanyName.trim().toLowerCase()}`;
      if (draftOwnerRef.current !== null && draftOwnerRef.current !== draftOwner) {
        clearEntryPointDraft('admin_raise');
        setPanelGeneration((generation) => generation + 1);
      }
      draftOwnerRef.current = draftOwner;
      setPanelMounted(true);
      setPanelOpen(true);
    },
    [blockedReason, canOpenBrief, current.status, normalisedEmail, shownCompanyName, runCheck]
  );

  // A refused raise means the address's check may no longer hold: drop it so the same email
  // checks again. When the server says the check is stale, close the panel and re-run it now.
  const handleRaiseRefused = useCallback(
    (recheck: boolean): void => {
      latestCheckRef.current = '';
      setCheckState({ status: 'idle' });
      if (!recheck) return;
      setPanelOpen(false);
      if (looksLikeEmail(normalisedEmail)) runCheck(normalisedEmail);
    },
    [normalisedEmail, runCheck]
  );

  const handleClose = useCallback((): void => setPanelOpen(false), []);
  const handleSubmitted = useCallback(
    (requestId: string): void => router.push(`/projects/${requestId}`),
    [router]
  );

  const emailHintId = `${ids}-email-hint`;
  const checkStatusId = `${ids}-check`;
  const blockedReasonId = `${ids}-blocked`;

  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-4">
      <p className="text-muted-foreground text-sm">Admin › Requests › New request</p>
      <BaloCard as="section" className="p-6">
        <form className="flex flex-col gap-5" onSubmit={handleSubmit} noValidate>
          <div className="flex flex-col gap-1.5">
            <h1 className="text-foreground text-2xl font-semibold">
              New request for a client who isn&apos;t on Balo yet
            </h1>
            <p className="text-muted-foreground text-sm">
              We set up their company now. They hear nothing from Balo until you send them a
              proposal. Fields marked * are required.
            </p>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <CompanyField
              id={`${ids}-company`}
              value={shownCompanyName}
              locked={unclaimedName !== null}
              onChange={setCompanyName}
            />
            {countryHidden ? null : (
              <CountryField
                id={`${ids}-country`}
                value={countryCode}
                onChange={setCountryCode}
                invalid={blockedReason === COUNTRY_BLOCKED_REASON}
                blockedReasonId={blockedReasonId}
              />
            )}
            <OwnerField
              id={`${ids}-owner`}
              staff={staff}
              canChooseOwner={canChooseOwner}
              ownerId={ownerId}
              onChange={setOwnerId}
            />
            <div className={FIELD_CLASS}>
              <Label htmlFor={`${ids}-first`}>
                Contact&apos;s first name
                <RequiredMark />
              </Label>
              <Input
                id={`${ids}-first`}
                value={firstName}
                required
                aria-required="true"
                maxLength={80}
                autoComplete="off"
                onChange={(event) => setFirstName(event.target.value)}
              />
            </div>
            <div className={FIELD_CLASS}>
              <Label htmlFor={`${ids}-last`}>
                Contact&apos;s last name
                <RequiredMark />
              </Label>
              <Input
                id={`${ids}-last`}
                value={lastName}
                required
                aria-required="true"
                maxLength={80}
                autoComplete="off"
                onChange={(event) => setLastName(event.target.value)}
              />
            </div>
            <div className={cn(FIELD_CLASS, 'sm:col-span-2')}>
              <Label htmlFor={`${ids}-title`}>
                Job title <span className="text-muted-foreground font-normal">(optional)</span>
              </Label>
              <Input
                id={`${ids}-title`}
                value={jobTitle}
                maxLength={120}
                autoComplete="off"
                onChange={(event) => setJobTitle(event.target.value)}
              />
            </div>
          </div>

          <div className={FIELD_CLASS}>
            <Label htmlFor={`${ids}-email`}>
              Contact&apos;s work email
              <RequiredMark />
            </Label>
            <Input
              id={`${ids}-email`}
              type="email"
              value={email}
              required
              aria-required="true"
              maxLength={254}
              autoComplete="off"
              aria-describedby={`${emailHintId} ${checkStatusId}`}
              onChange={(event) => setEmail(event.target.value)}
              onBlur={handleEmailBlur}
            />
            <p id={emailHintId} className="text-muted-foreground text-xs">
              The proposal goes here, and this address is the one that can accept it.
            </p>
          </div>

          <div id={checkStatusId} className="flex flex-col gap-3">
            {/* The live region holds only the transient states; a callout carries its own role, so
                nesting it here would announce it twice. */}
            <div aria-live="polite">
              {current.status === 'checking' ? (
                <p className="text-muted-foreground flex items-center gap-2 text-sm">
                  <Loader2 className="size-4 animate-spin" aria-hidden="true" />
                  Checking {normalisedEmail.split('@')[1] ?? 'that domain'}…
                </p>
              ) : null}
              {current.status === 'error' ? (
                <div className="border-border bg-muted/40 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl border p-4 text-sm">
                  <p className="text-foreground font-medium">We couldn&apos;t check that domain.</p>
                  <button type="button" onClick={handleRetry} className={TEXT_ACTION_CLASS}>
                    Retry
                  </button>
                </div>
              ) : null}
            </div>
            {check ? (
              <DomainCheckCallout
                check={check}
                companyName={shownCompanyName}
                contactFirstName={firstName}
                onCheckAgain={handleRetry}
              />
            ) : null}
          </div>

          <div className="bg-muted/40 flex flex-col gap-1 rounded-xl p-4">
            <p className="text-muted-foreground text-xs font-semibold tracking-wide uppercase">
              After this
            </p>
            <p className="text-muted-foreground text-sm leading-relaxed">
              You write the brief next, in the same panel clients use, and nothing is saved until
              you submit it. When the proposal is ready, you send it from the proposal page.
            </p>
          </div>

          <div className="flex flex-col gap-2">
            {blockedReason === null ? null : (
              <p id={blockedReasonId} className="text-muted-foreground text-xs sm:text-right">
                {blockedReason}
              </p>
            )}
            <div className="flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
              <Link href="/admin/requests" className={buttonVariants({ variant: 'outline' })}>
                Cancel
              </Link>
              <Button
                type="submit"
                disabled={blockedReason !== null}
                aria-describedby={blockedReason === null ? undefined : blockedReasonId}
              >
                Continue to the brief
              </Button>
            </div>
          </div>
        </form>
      </BaloCard>

      {panelMounted ? (
        <ProjectRequestPanel
          key={panelGeneration}
          open={panelOpen}
          onClose={handleClose}
          entryPoint="admin_raise"
          raiseFor={raiseFor}
          onSubmitted={handleSubmitted}
          onRaiseRefused={handleRaiseRefused}
        />
      ) : null}
    </div>
  );
}
