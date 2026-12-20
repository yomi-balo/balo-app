'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import * as Sentry from '@sentry/nextjs';
import { bpsToPercentInput, expectedTaxMinorFor } from '@balo/shared/tax';
import { Button } from '@/components/ui/button';
import type { BookingFundingMethodProperty } from '@balo/analytics/events';
import { track, BOOKING_EVENTS, CREDIT_EVENTS } from '@/lib/analytics';
import type { StartPurchaseInput } from '@/lib/credit/actions';
import type { PaymentMethodSource } from '@/lib/credit/api-client';
import { PayAction, type PayActionFailureReason } from '@/components/billing/top-up/PayAction';
import { PaymentMethodSection } from '@/components/billing/top-up/PaymentMethodSection';
import { PromoField, type AppliedPromo } from '@/components/billing/top-up/PromoField';
import { TopUpElements, isStripeConfigured } from '@/components/billing/top-up/TopUpElements';
import { usePurchaseRequestId } from '@/components/billing/top-up/use-purchase-request-id';
import { TAX_PREVIEW_NOTICES } from '@/components/billing/top-up/tax-preview-copy';
import type { PurchaseCompletion } from '@/components/billing/top-up/types';
import { formatAud } from '@/lib/credit/display-constants';
import type { BookingTopUpWallet, FundedVia } from '@/lib/booking/actions/booking-funding-types';
import { companyLabels, type CaseSavedNote } from '../booking-error-panels';
import { CreditAwaiter } from './credit-awaiter';
import { buildAmountChips, parseOtherAmount, type OtherAmountResult } from './funding-amount';
import { FundingAmountPicker } from './funding-amount-picker';
import {
  BusyButton,
  FundingFooter,
  FundingSection,
  bookingFundingTracker,
  creditSurfaceFor,
  useMountedRef,
} from './funding-frame';
import { FundingMethodPicker } from './funding-method-picker';
import {
  BOOKING_PAY_ERROR_COPY,
  FUNDING_AUD_LINE,
  PAY_AFTER_COPY,
  fundingCopyFor,
  type FundingContext,
  type FundingCopyBundle,
} from './funding-copy';
import { offersPayAfter, type RefusedFundingView } from './funding-disposition';
import { PayAfterFunding } from './pay-after-funding';

export interface BookingFundingBlockProps {
  readonly view: RefusedFundingView;
  /** Set when the case row was already written; the line is shown under the heading. */
  readonly caseSaved: CaseSavedNote | null;
  /** The dialog's own slot and company gates. */
  readonly ctaDisabled: boolean;
  /** The dialog validates the form and writes the draft. `false` abandons the press with no charge. */
  readonly onBeforePay: () => boolean;
  /**
   * Books the consultation with the SAME nonce. Called only after the wallet shows the credit
   * (top-up) or an active mandate (pay after). Resolves `true` once the consultation is booked,
   * `false` when it is not.
   */
  readonly onFunded: (funded: FundedVia) => Promise<boolean>;
  /** The member arm: keep the draft on this device and tell the billing admins. */
  readonly onSaveForLater: () => Promise<void>;
  readonly onBack: () => void;
  /** Whether Save keeps the typed details on this device (the member copy says so). */
  readonly draftKept: boolean;
  /**
   * Reports `true` while a payment, the wait for the credit or the booking itself is under way,
   * so the dialog can lock the controls that would change what is being paid for.
   */
  readonly onBusyChange: (busy: boolean) => void;
  /**
   * Reports `true` only while something is genuinely running — the payment, the wait for the
   * credit, or the booking — so the dialog can refuse to close mid-flight. Narrower than
   * `onBusyChange`: a payment whose credit could not be confirmed is busy (the amount is fixed)
   * but not in flight, and the client may close the dialog there.
   */
  readonly onInFlightChange: (inFlight: boolean) => void;
  /**
   * What this funds. `'booking'` (the default) is the booking flow. `'call'` is Call now (BAL-651):
   * the manager arm speaks "call" rather than "book" and fires no `BOOKING_EVENTS.FUNDING_*`, since
   * the call funding-gate events cover it. Only the manager arm is call-aware; the call funding
   * step renders its own panel for a member.
   */
  readonly context?: FundingContext;
}

type Stage = 'pay' | 'awaiting_credit' | 'booking' | 'credit_unconfirmed';

interface PendingTopUp {
  readonly paymentIntentId: string;
  readonly promoCodeId: string | null;
  readonly amountMinor: number;
  readonly promoMinor: number;
  readonly savedCard: boolean;
  /** The purchase re-armed the wallet's mandate, so the booking waits for it to be live. */
  readonly mandateCaptured: boolean;
}

/** The amount that will be charged, or `null` while "Other" holds nothing usable. */
function effectiveAmount(
  selectedMinor: number,
  parsedOther: OtherAmountResult | null
): number | null {
  if (parsedOther === null) return selectedMinor;
  return parsedOther.ok ? parsedOther.amountMinor : null;
}

/** What the polite live region says for the stage the block is in; empty while nothing runs. */
function stageStatusText(
  copy: FundingCopyBundle,
  stage: Stage,
  paying: boolean,
  companyName: string | null
): string {
  if (stage === 'pay') return paying ? copy.stage.processing : '';
  if (stage === 'credit_unconfirmed') return copy.creditPending(companyName);
  return copy.stage[stage];
}

type MemberFundingProps = Pick<
  BookingFundingBlockProps,
  'view' | 'caseSaved' | 'ctaDisabled' | 'onSaveForLater' | 'onBack' | 'draftKept'
>;

/** A member cannot top up: they keep the booking for a billing admin. No payment controls render. */
function MemberFunding({
  view,
  caseSaved,
  ctaDisabled,
  onSaveForLater,
  onBack,
  draftKept,
}: Readonly<MemberFundingProps>) {
  const [saving, setSaving] = useState(false);
  const mountedRef = useMountedRef();

  const handleSave = useCallback(() => {
    setSaving(true);
    onSaveForLater()
      .catch((error: unknown) => {
        Sentry.captureException(error, { tags: { feature: 'booking', step: 'save_for_later' } });
      })
      .finally(() => {
        if (mountedRef.current) setSaving(false);
      });
  }, [onSaveForLater, mountedRef]);

  return (
    <div className="space-y-3">
      <FundingSection view={view} caseSaved={caseSaved} draftKept={draftKept} />
      <FundingFooter onBack={onBack} backDisabled={saving}>
        {saving ? (
          <BusyButton label="Saving…" />
        ) : (
          <Button
            type="button"
            size="lg"
            className="min-h-11 w-full"
            disabled={ctaDisabled}
            onClick={handleSave}
          >
            Save and finish later
          </Button>
        )}
      </FundingFooter>
    </div>
  );
}

type ManagerFundingProps = Pick<
  BookingFundingBlockProps,
  | 'view'
  | 'caseSaved'
  | 'ctaDisabled'
  | 'onBeforePay'
  | 'onFunded'
  | 'onBack'
  | 'onBusyChange'
  | 'onInFlightChange'
  | 'context'
> & {
  readonly wallet: BookingTopUpWallet;
  readonly suggestedMinor: number;
  /** The method picker, when this block offers more than one method. */
  readonly methodPicker?: React.ReactNode;
};

/**
 * A billing manager pays here: pick an amount, pay, wait for the wallet to show the credit, then
 * book. The Payment Element and the saved-card row live in one section that is never unmounted.
 */
function ManagerFunding({
  view,
  wallet,
  suggestedMinor: suggested,
  caseSaved,
  ctaDisabled,
  onBeforePay,
  onFunded,
  onBack,
  onBusyChange,
  onInFlightChange,
  context = 'booking',
  methodPicker,
}: Readonly<ManagerFundingProps>) {
  const copy = fundingCopyFor(context);
  const trackBooking = bookingFundingTracker(context);
  const companyName = view.company.name;
  const stripeConfigured = isStripeConfigured();
  const mountedRef = useMountedRef();

  const [amountMinor, setAmountMinor] = useState(suggested);
  const [other, setOther] = useState(false);
  const [otherValue, setOtherValue] = useState('');
  const [promo, setPromo] = useState<AppliedPromo | null>(null);
  const [source, setSource] = useState<PaymentMethodSource>(
    wallet.savedCard === null ? 'new_card' : 'saved_card'
  );
  const [stage, setStage] = useState<Stage>('pay');
  const [pending, setPending] = useState<PendingTopUp | null>(null);
  const [pollAttempt, setPollAttempt] = useState(0);
  const [paying, setPaying] = useState(false);
  const ctaSlotRef = useRef<HTMLDivElement>(null);

  // Anything past the pay button (a payment in flight, or a payment made) fixes what is being paid
  // for, so the dialog locks the controls that would change it.
  const busy = paying || stage !== 'pay';
  useEffect(() => {
    onBusyChange(busy);
  }, [busy, onBusyChange]);
  useEffect(() => () => onBusyChange(false), [onBusyChange]);
  // `paying` is reported by the pay action, which unmounts once the payment completes, so it is
  // read only while that action is on screen.
  const inFlight =
    (stage === 'pay' && paying) || stage === 'awaiting_credit' || stage === 'booking';
  useEffect(() => {
    onInFlightChange(inFlight);
  }, [inFlight, onInFlightChange]);
  useEffect(() => () => onInFlightChange(false), [onInFlightChange]);

  // The button that held focus is replaced as the stage moves on; the slot keeps it.
  const stageRef = useRef(stage);
  useEffect(() => {
    if (stageRef.current === stage) return;
    stageRef.current = stage;
    const active = globalThis.document.activeElement;
    const slot = ctaSlotRef.current;
    if (slot !== null && (active === null || active === globalThis.document.body)) slot.focus();
  }, [stage]);

  const parsedOther = other ? parseOtherAmount(otherValue, suggested) : null;
  const effectiveMinor = effectiveAmount(amountMinor, parsedOther);
  const payAmount = effectiveMinor ?? suggested;
  const promoMinor = promo?.minor ?? 0;
  const { tax } = view;
  const taxMinor = expectedTaxMinorFor(tax, payAmount);
  const taxPayable = tax.state === 'applies' || tax.state === 'none';
  const billingEntity = taxPayable ? tax.billingEntityCode : null;

  const { clientRequestId, rotate } = usePurchaseRequestId(
    `${payAmount}:${taxMinor}:${promo?.code ?? ''}:${source}`
  );

  const handleSourceChange = useCallback(
    (next: PaymentMethodSource) => {
      setSource(next);
      track(CREDIT_EVENTS.PAYMENT_METHOD_CHANGED, { to: next, surface: creditSurfaceFor(context) });
    },
    [context]
  );
  const handleUseDifferentCard = useCallback(
    () => handleSourceChange('new_card'),
    [handleSourceChange]
  );
  const handleApplied = useCallback((applied: AppliedPromo) => setPromo(applied), []);
  const handleRemoved = useCallback(() => setPromo(null), []);
  const handleFailure = useCallback(
    (reason: PayActionFailureReason) => {
      trackBooking(BOOKING_EVENTS.FUNDING_FAILED, { reason });
    },
    [trackBooking]
  );

  const buildStartInput = useCallback(
    (): StartPurchaseInput => ({
      amountMinor: payAmount,
      expectedTaxMinor: taxMinor,
      clientRequestId,
      promoCode: promo?.code,
      lowBalance: 'keep',
      paymentMethodSource: source,
    }),
    [payAmount, taxMinor, clientRequestId, promo?.code, source]
  );

  const handleComplete = useCallback(
    (completion: PurchaseCompletion) => {
      setPending({
        paymentIntentId: completion.paymentIntentId,
        promoCodeId: completion.promoCodeId,
        amountMinor: completion.amountMinor,
        promoMinor: completion.promoMinor,
        savedCard: wallet.savedCard !== null && source === 'saved_card',
        mandateCaptured: completion.mandateCaptured,
      });
      setStage('awaiting_credit');
    },
    [wallet.savedCard, source]
  );

  const bookAfterCredit = useCallback(
    async (topUp: PendingTopUp, promoGranted: boolean) => {
      setStage('booking');
      trackBooking(BOOKING_EVENTS.FUNDED, { method: 'topup', saved_card: topUp.savedCard });
      let booked = false;
      try {
        booked = await onFunded({
          method: 'topup',
          creditedMinor: topUp.amountMinor + (promoGranted ? topUp.promoMinor : 0),
          companyName,
        });
      } catch (error) {
        Sentry.captureException(error, { tags: { feature: 'booking', step: 'funded_book' } });
      }
      if (booked) return;
      // `FUNDED` fired before the outcome was known; this closes it out as a failed booking.
      trackBooking(BOOKING_EVENTS.FUNDING_FAILED, { reason: 'booking_failed' });
      if (!mountedRef.current) return;
      // The credit has landed but the booking has not, and the block is still on screen: the
      // payment's key is spent, so the next press is a new attempt rather than a replay of it.
      rotate();
      setPaying(false);
      setStage('pay');
      setPending(null);
    },
    [onFunded, companyName, mountedRef, rotate, trackBooking]
  );

  const handleCredited = useCallback(
    (promoGranted: boolean) => {
      if (pending === null) return;
      bookAfterCredit(pending, promoGranted).catch(() => undefined);
    },
    [pending, bookAfterCredit]
  );
  const handleUnconfirmed = useCallback(() => {
    setStage('credit_unconfirmed');
    trackBooking(BOOKING_EVENTS.FUNDING_FAILED, { reason: 'credit_timeout' });
  }, [trackBooking]);
  const handleBookNow = useCallback(() => {
    setPollAttempt((attempt) => attempt + 1);
    setStage('awaiting_credit');
  }, []);

  const idleLabel = copy.topUpLabel(effectiveMinor);

  let cta: React.ReactNode;
  if (!stripeConfigured) {
    cta = (
      <Button type="button" size="lg" disabled className="min-h-11 w-full">
        {idleLabel}
      </Button>
    );
  } else if (stage === 'pay') {
    cta = (
      <PayAction
        amountMinor={payAmount}
        taxMinor={taxMinor}
        billingEntity={billingEntity}
        promoMinor={promoMinor}
        promoCode={promo?.code ?? null}
        promoCodeId={promo?.promoCodeId ?? null}
        paymentMethodSource={source}
        disabled={ctaDisabled || effectiveMinor === null || !taxPayable}
        buildStartInput={buildStartInput}
        onComplete={handleComplete}
        onUseDifferentCard={handleUseDifferentCard}
        onCardDeclined={rotate}
        idleLabel={idleLabel}
        processingLabel={copy.stage.processing}
        onProcessingChange={setPaying}
        surface={creditSurfaceFor(context)}
        beforeStart={onBeforePay}
        onFailure={handleFailure}
        errorCopy={BOOKING_PAY_ERROR_COPY}
      />
    );
  } else if (stage === 'credit_unconfirmed') {
    cta = (
      <Button
        type="button"
        size="lg"
        className="min-h-11 w-full"
        disabled={ctaDisabled}
        onClick={handleBookNow}
      >
        {copy.creditRetryLabel}
      </Button>
    );
  } else {
    cta = (
      <BusyButton
        label={stage === 'awaiting_credit' ? copy.stage.awaiting_credit : copy.stage.booking}
      />
    );
  }

  const statusText = stageStatusText(copy, stage, paying, companyName);

  return (
    <TopUpElements initialAmountMinor={suggested + taxMinor}>
      <div className="space-y-3">
        <FundingSection view={view} caseSaved={caseSaved} draftKept context={context}>
          <div className="flex flex-col gap-[18px] p-4 sm:p-[18px]">
            {stripeConfigured ? (
              <fieldset disabled={busy} className="m-0 min-w-0 space-y-[18px] border-0 p-0">
                {methodPicker}
                <FundingAmountPicker
                  chips={buildAmountChips(suggested)}
                  amountMinor={amountMinor}
                  onAmountChange={setAmountMinor}
                  other={other}
                  onOtherChange={setOther}
                  otherValue={otherValue}
                  onOtherValueChange={setOtherValue}
                  otherError={parsedOther !== null && !parsedOther.ok ? parsedOther.error : null}
                  minMinor={suggested}
                  effectiveMinor={effectiveMinor}
                  promoMinor={promoMinor}
                  companyLabel={companyLabels(companyName).mid}
                />
                {tax.state === 'applies' && (
                  <p className="text-muted-foreground text-sm font-medium tabular-nums">
                    + {formatAud(taxMinor)} {tax.label} ({bpsToPercentInput(tax.rateBps)}%) —{' '}
                    {formatAud(payAmount + taxMinor)} charged in total
                  </p>
                )}
                {(tax.state === 'blocked' || tax.state === 'unavailable') && (
                  <output className="text-muted-foreground block text-sm font-medium">
                    {TAX_PREVIEW_NOTICES[tax.state]}
                  </output>
                )}
                <PromoField promo={promo} onApplied={handleApplied} onRemoved={handleRemoved} />
                <PaymentMethodSection
                  savedCard={wallet.savedCard}
                  source={source}
                  onSourceChange={handleSourceChange}
                />
              </fieldset>
            ) : (
              <p className="text-muted-foreground text-sm font-medium">
                Card payments aren&apos;t configured right now. Please try again later.
              </p>
            )}
          </div>
        </FundingSection>

        <div role="status" aria-live="polite" className="sr-only">
          {statusText}
        </div>
        {stage === 'credit_unconfirmed' && (
          <p className="text-muted-foreground bg-muted/50 rounded-lg px-3 py-2.5 text-sm leading-relaxed">
            {copy.creditPending(companyName)}
          </p>
        )}

        <FundingFooter
          onBack={onBack}
          backDisabled={stage === 'awaiting_credit' || stage === 'booking'}
          slotRef={ctaSlotRef}
        >
          {cta}
        </FundingFooter>
        <p className="text-muted-foreground text-center text-xs">{FUNDING_AUD_LINE}</p>

        {stage === 'awaiting_credit' && pending !== null && (
          <CreditAwaiter
            key={pollAttempt}
            paymentIntentId={pending.paymentIntentId}
            promoCodeId={pending.promoCodeId}
            awaitMandate={pending.mandateCaptured}
            onCredited={handleCredited}
            onUnconfirmed={handleUnconfirmed}
          />
        )}
      </div>
    </TopUpElements>
  );
}

type ManagerFundingMethodsProps = Omit<ManagerFundingProps, 'methodPicker'>;

/**
 * A billing manager's choice of method. The default is "Top up now"; the picker appears only where
 * pay after is offered (setup and reserved arms) and card payments are configured. Switching
 * remounts the other method's controls afresh.
 */
function ManagerFundingMethods(props: Readonly<ManagerFundingMethodsProps>) {
  const { view, wallet, suggestedMinor, onFunded, context = 'booking' } = props;
  const trackBooking = bookingFundingTracker(context);
  const [method, setMethod] = useState<BookingFundingMethodProperty>('topup');
  const offered = offersPayAfter(view) && isStripeConfigured();

  // Switching swaps the whole controls, which remounts the picker; focus follows the choice.
  const refocusPickerRef = useRef(false);
  useEffect(() => {
    if (!refocusPickerRef.current) return;
    refocusPickerRef.current = false;
    globalThis.document
      .querySelector<HTMLElement>(
        `[role="radiogroup"][aria-label="${PAY_AFTER_COPY.methodGroupLabel}"] [aria-checked="true"]`
      )
      ?.focus();
  }, [method]);

  const handleMethodChange = useCallback(
    (next: BookingFundingMethodProperty) => {
      if (next === method) return;
      refocusPickerRef.current = true;
      setMethod(next);
      trackBooking(BOOKING_EVENTS.FUNDING_METHOD_SELECTED, { method: next });
    },
    [method, trackBooking]
  );

  const methodPicker = offered ? (
    <FundingMethodPicker
      method={method}
      onMethodChange={handleMethodChange}
      companyName={view.company.name}
      context={context}
    />
  ) : undefined;

  if (offered && method === 'pay_after') {
    return (
      <PayAfterFunding
        view={view}
        wallet={wallet}
        caseSaved={props.caseSaved}
        ctaDisabled={props.ctaDisabled}
        onBeforePay={props.onBeforePay}
        onFunded={onFunded}
        onBack={props.onBack}
        onBusyChange={props.onBusyChange}
        onInFlightChange={props.onInFlightChange}
        methodPicker={methodPicker}
        context={context}
      />
    );
  }
  return <ManagerFunding {...props} suggestedMinor={suggestedMinor} methodPicker={methodPicker} />;
}

/**
 * The funding fix shown inline on Review & confirm when the pre-flight refused the booking.
 *
 * A billing manager of the active company tops up here and the booking follows, or (setup and
 * reserved arms) chooses to pay after the call; a member saves the booking for a billing admin.
 * The block never books on its own say-so: `onFunded` is called only after the wallet shows the
 * credit or an active mandate, and a Stripe return is neither.
 *
 * Renders nothing for a manager whose view carries no wallet; `resolveFundingDisposition` sends
 * that case to the full panel.
 */
export function BookingFundingBlock({
  view,
  caseSaved,
  ctaDisabled,
  onBeforePay,
  onFunded,
  onSaveForLater,
  onBack,
  draftKept,
  onBusyChange,
  onInFlightChange,
  context = 'booking',
}: Readonly<BookingFundingBlockProps>): React.JSX.Element | null {
  const trackBooking = bookingFundingTracker(context);
  const shownKey = `${view.arm}:${view.company.id}`;
  const shownKeyRef = useRef<string | null>(null);
  useEffect(() => {
    if (shownKeyRef.current === shownKey) return;
    shownKeyRef.current = shownKey;
    trackBooking(BOOKING_EVENTS.FUNDING_SHOWN, {
      arm: view.arm,
      can_manage_billing: view.canManageBilling,
    });
  }, [shownKey, view.arm, view.canManageBilling, trackBooking]);

  if (!view.canManageBilling) {
    return (
      <MemberFunding
        view={view}
        caseSaved={caseSaved}
        ctaDisabled={ctaDisabled}
        onSaveForLater={onSaveForLater}
        onBack={onBack}
        draftKept={draftKept}
      />
    );
  }
  if (view.wallet === null || view.suggestedTopUpMinor === null) return null;
  // Keyed on the amount the booking needs: a re-read that changes it starts the controls afresh,
  // so a stale amount or promo is never charged against a different shortfall.
  return (
    <ManagerFundingMethods
      key={view.suggestedTopUpMinor}
      view={view}
      wallet={view.wallet}
      suggestedMinor={view.suggestedTopUpMinor}
      caseSaved={caseSaved}
      ctaDisabled={ctaDisabled}
      onBeforePay={onBeforePay}
      onFunded={onFunded}
      onBack={onBack}
      onBusyChange={onBusyChange}
      onInFlightChange={onInFlightChange}
      context={context}
    />
  );
}
