'use client';

import { useEffect, useRef } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Calendar, Check, Clock, Smartphone } from 'lucide-react';
import { BOOKABLE_STEP_KEYS, type BookableStepsSurface } from '@balo/shared/experts';
import { Button } from '@/components/ui/button';
import { PROVIDER_META } from '@/app/(dashboard)/expert/settings/_lib/calendar-providers';
import { PhoneVerificationFlow } from '@/components/balo/phone-verification-flow';
import { cn } from '@/lib/utils';
import { expertSettingsHrefFor } from '@/lib/constants/expert-checklist';
import {
  AVAILABILITY_STEP_HINT,
  BOOKABLE_STEP_COPY,
  CALENDAR_PENDING_HINT,
  CALENDAR_RECONNECT_COPY,
  EOI_CALENDAR_DRAFT_NOTE,
  PHONE_STEP_HINT,
  calendarStepHint,
  formatPhoneForDisplay,
  type BookableStepsView,
} from '@/lib/expert/bookable-steps';
import { CalendarStepButtons } from './calendar-step-buttons';
import type { BookableStepsState } from './use-bookable-steps';

type Tint = 'primary' | 'success' | 'muted';

const TINT_CLASSES: Record<Tint, string> = {
  primary: 'bg-primary/10 text-primary',
  success: 'bg-success/10 text-success',
  muted: 'bg-muted text-muted-foreground',
};

interface BookableStepsProps {
  readonly view: BookableStepsView;
  readonly surface: BookableStepsSurface;
  /** What `useBookableSteps` returned for this view; the caller owns the hook so it can react. */
  readonly state: BookableStepsState;
  /** The client company, named in the EOI copy. */
  readonly companyName: string;
  /** The page a calendar connect returns to; `null` lands on Settings → Schedule. */
  readonly returnTo: string | null;
  /** Also render the rows that were already done before this page loaded. */
  readonly showCompleted?: boolean;
  readonly heading?: string;
}

function StepRow({
  tint,
  icon: Icon,
  rowRef,
  children,
}: Readonly<{
  tint: Tint;
  icon: React.ComponentType<{ className?: string }>;
  /** Makes the row programmatically focusable, so focus has somewhere to land after a step. */
  rowRef?: React.Ref<HTMLLIElement>;
  children: React.ReactNode;
}>): React.JSX.Element {
  return (
    <li ref={rowRef} tabIndex={rowRef ? -1 : undefined} className="flex gap-3 focus:outline-none">
      <span
        className={cn(
          'flex h-9 w-9 shrink-0 items-center justify-center rounded-full',
          TINT_CLASSES[tint]
        )}
      >
        <Icon className="h-4 w-4" />
      </span>
      <div className="min-w-0 flex-1">{children}</div>
    </li>
  );
}

function StepTitle({ children }: Readonly<{ children: React.ReactNode }>): React.JSX.Element {
  return <p className="text-foreground text-sm font-semibold">{children}</p>;
}

function StepSub({ children }: Readonly<{ children: React.ReactNode }>): React.JSX.Element {
  return <p className="text-muted-foreground mt-0.5 text-[13px] leading-relaxed">{children}</p>;
}

function TextLink({
  onClick,
  children,
}: Readonly<{ onClick: () => void; children: React.ReactNode }>): React.JSX.Element {
  return (
    <button
      type="button"
      onClick={onClick}
      className="text-primary text-[13px] font-semibold hover:underline"
    >
      {children}
    </button>
  );
}

function PhoneRow({
  view,
  surface,
  state,
  showCompleted,
}: Readonly<{
  view: BookableStepsView;
  surface: BookableStepsSurface;
  state: BookableStepsState;
  showCompleted: boolean;
}>): React.JSX.Element | null {
  const copy = BOOKABLE_STEP_COPY.phone;
  const missing = view.missing.includes('phone');
  const doneHere = state.justVerifiedPhone !== null;
  const { setEditingPhone, markPhoneVerified, justVerifiedPhone } = state;
  const doneRowRef = useRef<HTMLLIElement>(null);

  // The verify field unmounts once the number is confirmed, which would drop focus to <body>.
  useEffect(() => {
    if (justVerifiedPhone !== null) doneRowRef.current?.focus();
  }, [justVerifiedPhone]);

  if (state.editingPhone && view.viewerIsExpert) {
    return (
      <StepRow tint="primary" icon={Smartphone}>
        <StepTitle>Change your mobile number</StepTitle>
        <div className="mt-2">
          <PhoneVerificationFlow
            mode="inline"
            surface={surface}
            initialPhone={state.justVerifiedPhone ?? view.unverifiedPhone ?? undefined}
            onVerified={markPhoneVerified}
          />
          <div className="mt-2">
            <TextLink onClick={() => setEditingPhone(false)}>Keep current number</TextLink>
          </div>
        </div>
      </StepRow>
    );
  }

  if (missing && !doneHere) {
    if (!view.viewerIsExpert) {
      return (
        <StepRow tint="muted" icon={Smartphone}>
          <StepTitle>{copy.teammateTitle}</StepTitle>
          <StepSub>{copy.teammateHint}</StepSub>
        </StepRow>
      );
    }
    return (
      <StepRow tint="primary" icon={Smartphone}>
        <StepTitle>{copy.title}</StepTitle>
        <StepSub>{PHONE_STEP_HINT}</StepSub>
        <div className="mt-2">
          <PhoneVerificationFlow
            mode="inline"
            surface={surface}
            initialPhone={view.unverifiedPhone ?? undefined}
            onVerified={markPhoneVerified}
          />
        </div>
      </StepRow>
    );
  }

  if (!doneHere && !showCompleted) return null;

  return (
    <StepRow tint="success" icon={Check} rowRef={doneRowRef}>
      <StepTitle>{copy.doneTitle}</StepTitle>
      {view.viewerIsExpert && (
        <StepSub>
          {state.justVerifiedPhone ? `${formatPhoneForDisplay(state.justVerifiedPhone)} · ` : ''}
          <TextLink onClick={() => setEditingPhone(true)}>Change</TextLink>
        </StepSub>
      )}
    </StepRow>
  );
}

/** The calendar row while the step is still open: connect, reconnect, or wait for setup. */
function OpenCalendarRow({
  view,
  surface,
  justConnected,
  companyName,
  returnTo,
}: Readonly<{
  view: BookableStepsView;
  surface: BookableStepsSurface;
  justConnected: BookableStepsState['justConnected'];
  companyName: string;
  returnTo: string | null;
}>): React.JSX.Element {
  const router = useRouter();
  const copy = BOOKABLE_STEP_COPY.calendar;
  // A connect that just came back pending outranks the loaded state, which may predate it.
  const calendarState = justConnected?.syncPending ? 'pending' : view.calendarState;
  const reconnect = calendarState === 'needs_reconnect';

  if (!view.viewerIsExpert) {
    return (
      <StepRow tint="muted" icon={Calendar}>
        <StepTitle>
          {reconnect ? CALENDAR_RECONNECT_COPY.teammateTitle : copy.teammateTitle}
        </StepTitle>
        <StepSub>{copy.teammateHint}</StepSub>
      </StepRow>
    );
  }
  if (calendarState === 'pending') {
    return (
      <StepRow tint="primary" icon={Calendar}>
        <StepTitle>{copy.title}</StepTitle>
        <StepSub>
          {CALENDAR_PENDING_HINT} <TextLink onClick={() => router.refresh()}>Check again</TextLink>
        </StepSub>
      </StepRow>
    );
  }
  return (
    <StepRow tint="primary" icon={Calendar}>
      <StepTitle>{reconnect ? CALENDAR_RECONNECT_COPY.title : copy.title}</StepTitle>
      <StepSub>
        {reconnect ? CALENDAR_RECONNECT_COPY.hint : calendarStepHint(surface, companyName)}
      </StepSub>
      <CalendarStepButtons
        surface={surface}
        returnTo={returnTo}
        source={reconnect ? 'reconnect' : 'first_connect'}
      />
      {surface === 'eoi' && (
        <p className="text-muted-foreground mt-2 text-[13px]">{EOI_CALENDAR_DRAFT_NOTE}</p>
      )}
    </StepRow>
  );
}

function CalendarRow({
  view,
  surface,
  state,
  companyName,
  returnTo,
  showCompleted,
}: Readonly<{
  view: BookableStepsView;
  surface: BookableStepsSurface;
  state: BookableStepsState;
  companyName: string;
  returnTo: string | null;
  showCompleted: boolean;
}>): React.JSX.Element | null {
  const copy = BOOKABLE_STEP_COPY.calendar;
  const { justConnected } = state;

  if (view.missing.includes('calendar')) {
    return (
      <OpenCalendarRow
        view={view}
        surface={surface}
        justConnected={justConnected}
        companyName={companyName}
        returnTo={returnTo}
      />
    );
  }

  if (justConnected === null && !showCompleted) return null;

  const provider = justConnected?.provider;
  return (
    <StepRow tint="success" icon={Check}>
      <StepTitle>
        {provider ? `${PROVIDER_META[provider].label} connected` : copy.doneTitle}
      </StepTitle>
    </StepRow>
  );
}

function AvailabilityRow({
  view,
  showCompleted,
}: Readonly<{ view: BookableStepsView; showCompleted: boolean }>): React.JSX.Element | null {
  const copy = BOOKABLE_STEP_COPY.availability;

  if (view.missing.includes('availability')) {
    if (!view.viewerIsExpert) {
      return (
        <StepRow tint="muted" icon={Clock}>
          <StepTitle>{copy.teammateTitle}</StepTitle>
          <StepSub>{copy.teammateHint}</StepSub>
        </StepRow>
      );
    }
    return (
      <StepRow tint="primary" icon={Clock}>
        <StepTitle>{copy.title}</StepTitle>
        <StepSub>{AVAILABILITY_STEP_HINT}</StepSub>
        <div className="mt-3">
          <Button asChild variant="outline" className="min-h-11">
            <Link href={expertSettingsHrefFor('availability')}>Set availability</Link>
          </Button>
        </div>
      </StepRow>
    );
  }

  if (!showCompleted) return null;
  return (
    <StepRow tint="success" icon={Check}>
      <StepTitle>{copy.doneTitle}</StepTitle>
    </StepRow>
  );
}

/**
 * BAL-706 — the shared "Before you send" steps: verify a mobile number inline, connect a
 * calendar, set weekly availability. One definition, mounted on the EOI card, the expert's case
 * page and the dashboard checklist. Renders nothing when no step is missing and none was
 * completed on this page.
 */
export function BookableSteps({
  view,
  surface,
  state,
  companyName,
  returnTo,
  showCompleted = false,
  heading,
}: Readonly<BookableStepsProps>): React.JSX.Element | null {
  if (!state.visible) return null;

  return (
    <div>
      {heading && (
        <p className="text-muted-foreground mb-3 text-[11px] font-bold tracking-wider uppercase">
          {heading}
        </p>
      )}
      <ul className="space-y-4" aria-label={heading ?? 'Steps to become bookable'}>
        {BOOKABLE_STEP_KEYS.map((key) => {
          switch (key) {
            case 'phone':
              return (
                <PhoneRow
                  key={key}
                  view={view}
                  surface={surface}
                  state={state}
                  showCompleted={showCompleted}
                />
              );
            case 'calendar':
              return (
                <CalendarRow
                  key={key}
                  view={view}
                  surface={surface}
                  state={state}
                  companyName={companyName}
                  returnTo={returnTo}
                  showCompleted={showCompleted}
                />
              );
            case 'availability':
              return <AvailabilityRow key={key} view={view} showCompleted={showCompleted} />;
          }
        })}
      </ul>
    </div>
  );
}
