import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

// ── Stripe.js mocks ──────────────────────────────────────────────────────────

const mockConfirmPayment = vi.fn();
const mockConfirmSetup = vi.fn();
const mockHandleNextAction = vi.fn();
const mockRetrievePaymentIntent = vi.fn();
const mockSubmit = vi.fn();
const mockUpdate = vi.fn();

const { mockRefresh } = vi.hoisted(() => ({ mockRefresh: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: mockRefresh }) }));
vi.mock('@stripe/react-stripe-js', () => ({
  useStripe: () => ({
    confirmPayment: mockConfirmPayment,
    confirmSetup: mockConfirmSetup,
    handleNextAction: mockHandleNextAction,
    retrievePaymentIntent: mockRetrievePaymentIntent,
  }),
  useElements: () => ({ submit: mockSubmit, update: mockUpdate }),
}));

const mockStartPurchaseAction = vi.fn();
vi.mock('@/lib/credit/actions', () => ({
  startPurchaseAction: (...args: unknown[]) => mockStartPurchaseAction(...args),
}));

import { PayAction, GENERIC_NO_CHARGE_COPY } from './PayAction';
import { track, CREDIT_EVENTS } from '@/lib/analytics';
import type { StartPurchaseInput, LowBalanceMode } from '@/lib/credit/actions';
import type { PaymentMethodSource } from '@/lib/credit/api-client';
import type { PurchaseCompletion } from './types';

// BAL-529 §G — the module is pure and jsdom's `sessionStorage` is real, so assert on real
// storage exactly as `card-capture-panel.test.tsx` does. No `@/lib/stripe/setup-intent-return`
// mock is added here.
const SETUP_INTENT_KEY = 'balo.stripe.setup-intent.v1';

// ── Fixtures ─────────────────────────────────────────────────────────────────

function renderAction(overrides: {
  lowBalanceMode?: LowBalanceMode;
  paymentMethodSource?: PaymentMethodSource;
  onComplete?: (c: PurchaseCompletion) => void;
  onUseDifferentCard?: () => void;
  onCardDeclined?: () => void;
  disabled?: boolean;
  extra?: Partial<React.ComponentProps<typeof PayAction>>;
}) {
  const onComplete = overrides.onComplete ?? vi.fn();
  const onUseDifferentCard = overrides.onUseDifferentCard ?? vi.fn();
  const onCardDeclined = overrides.onCardDeclined ?? vi.fn();
  const source = overrides.paymentMethodSource ?? 'new_card';
  const buildStartInput = (): StartPurchaseInput => ({
    amountMinor: 100_000,
    expectedTaxMinor: 0,
    clientRequestId: '550e8400-e29b-41d4-a716-446655440002',
    config: {
      lowBalanceMode: overrides.lowBalanceMode ?? 'keep_going',
      topupReloadMinor: 30_000,
      topupThresholdMinor: 5_000,
    },
    paymentMethodSource: source,
  });
  render(
    <PayAction
      amountMinor={100_000}
      taxMinor={0}
      promoMinor={0}
      promoCodeId={null}
      promoCode={null}
      lowBalanceMode={overrides.lowBalanceMode ?? 'keep_going'}
      paymentMethodSource={source}
      disabled={overrides.disabled}
      buildStartInput={buildStartInput}
      onComplete={onComplete}
      onUseDifferentCard={onUseDifferentCard}
      onCardDeclined={onCardDeclined}
      {...overrides.extra}
    />
  );
  return { onComplete, onUseDifferentCard, onCardDeclined };
}

describe('PayAction', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    // BAL-529 §G — jsdom persists sessionStorage AND the URL across tests in a file.
    globalThis.sessionStorage.clear();
    globalThis.history.replaceState({}, '', '/billing/top-up');
    mockSubmit.mockResolvedValue({});
    mockStartPurchaseAction.mockResolvedValue({
      ok: true,
      outcome: 'needs_client_confirmation',
      clientSecret: 'pi_secret',
      paymentIntentId: 'pi_1',
      mandate: { outcome: 'requires_action', clientSecret: 'seti_secret' },
      walletId: 'wallet-1',
    });
    mockConfirmPayment.mockResolvedValue({
      paymentIntent: { status: 'succeeded', payment_method: 'pm_123' },
    });
    mockConfirmSetup.mockResolvedValue({});
    // ⚠ BAL-515 — this default USED TO BE `{}` (no error, no intent), which the pre-fix code read
    // as success. That is precisely why the suite could not detect the 3DS replay bug: an
    // abandoned challenge and a completed one were indistinguishable to the assertion. The
    // default now models a genuinely COMPLETED challenge, so the failure cases have to say so.
    mockHandleNextAction.mockResolvedValue({
      paymentIntent: { status: 'succeeded' },
      setupIntent: { status: 'succeeded' },
    });
    // ⚠ THE DEFAULT IS A PROVABLY-UNPAID INTENT. `handleNextAction` rejecting is ambiguous on its
    // own — it rejects both for an already-SUCCEEDED intent and for a genuinely unpaid one — so
    // every test that drives that rejection has to say which. Defaulting to unpaid keeps the
    // pre-existing "rotate on a rejection" expectation meaningful; the replay case sets its own.
    mockRetrievePaymentIntent.mockResolvedValue({
      paymentIntent: { status: 'requires_payment_method' },
    });
  });

  // ── The four cases lifted from PaymentSection.test.tsx (the hoist regression net) ──

  it('confirms the PaymentIntent THEN the SetupIntent with the saved payment method', async () => {
    const { onComplete } = renderAction({ lowBalanceMode: 'keep_going' });

    await userEvent.click(screen.getByRole('button', { name: /Pay/i }));

    await waitFor(() => expect(onComplete).toHaveBeenCalled());

    expect(mockSubmit).toHaveBeenCalled();
    expect(mockStartPurchaseAction).toHaveBeenCalled();
    expect(mockConfirmPayment).toHaveBeenCalledWith(
      expect.objectContaining({
        clientSecret: 'pi_secret',
        redirect: 'if_required',
        confirmParams: expect.objectContaining({ return_url: expect.any(String) }),
      })
    );
    expect(mockConfirmSetup).toHaveBeenCalledWith(
      expect.objectContaining({
        clientSecret: 'seti_secret',
        redirect: 'if_required',
        confirmParams: expect.objectContaining({ payment_method: 'pm_123' }),
      })
    );
    const payOrder = mockConfirmPayment.mock.invocationCallOrder[0] ?? 0;
    const setupOrder = mockConfirmSetup.mock.invocationCallOrder[0] ?? 0;
    expect(payOrder).toBeLessThan(setupOrder);

    expect(onComplete).toHaveBeenCalledWith(
      expect.objectContaining({ mandateCaptured: true, lowBalanceMode: 'keep_going' })
    );
  });

  it('surfaces a decline/SCA error, charges nothing, and returns to idle', async () => {
    mockConfirmPayment.mockResolvedValue({ error: { message: 'Your card was declined.' } });
    const { onComplete } = renderAction({ lowBalanceMode: 'notify_only' });

    await userEvent.click(screen.getByRole('button', { name: /Pay/i }));

    expect(await screen.findByRole('alert')).toHaveTextContent(/declined/i);
    expect(mockConfirmSetup).not.toHaveBeenCalled();
    expect(onComplete).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: /Pay/i })).toBeEnabled();
  });

  it('completes with mandateCaptured=false when the charge succeeds but the SetupIntent fails', async () => {
    mockConfirmSetup.mockResolvedValue({ error: { message: 'setup failed' } });
    const { onComplete } = renderAction({ lowBalanceMode: 'auto_topup' });

    await userEvent.click(screen.getByRole('button', { name: /Pay/i }));

    await waitFor(() => expect(onComplete).toHaveBeenCalled());
    expect(mockConfirmPayment).toHaveBeenCalled();
    expect(mockConfirmSetup).toHaveBeenCalled();
    expect(onComplete).toHaveBeenCalledWith(
      expect.objectContaining({ mandateCaptured: false, lowBalanceMode: 'auto_topup' })
    );
  });

  it('does not attempt payment when start fails (invalid input / no charge)', async () => {
    mockStartPurchaseAction.mockResolvedValue({ ok: false, error: 'invalid_input' });
    const { onComplete } = renderAction({ lowBalanceMode: 'notify_only' });

    await userEvent.click(screen.getByRole('button', { name: /Pay/i }));

    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(mockConfirmPayment).not.toHaveBeenCalled();
    expect(onComplete).not.toHaveBeenCalled();
  });

  // ── Tax (BAL-714) ─────────────────────────────────────────────────────────

  it('labels Pay with credit + GST and keeps the Payment Element on that total', async () => {
    renderAction({ extra: { taxMinor: 10_000 } });

    expect(screen.getByRole('button', { name: 'Pay A$1,100.00' })).toBeEnabled();
    await waitFor(() => expect(mockUpdate).toHaveBeenCalledWith({ amount: 110_000 }));
  });

  it('hands the receipt the tax and billing entity of the charge', async () => {
    const { onComplete } = renderAction({
      extra: { taxMinor: 10_000, billingEntity: 'AU' },
    });

    await userEvent.click(screen.getByRole('button', { name: /Pay/i }));

    await waitFor(() => expect(onComplete).toHaveBeenCalled());
    expect(onComplete).toHaveBeenCalledWith(
      expect.objectContaining({ amountMinor: 100_000, taxMinor: 10_000, billingEntity: 'AU' })
    );
  });

  it('defaults the billing entity to null', async () => {
    const { onComplete } = renderAction({});
    await userEvent.click(screen.getByRole('button', { name: /Pay/i }));
    await waitFor(() => expect(onComplete).toHaveBeenCalled());
    expect(onComplete).toHaveBeenCalledWith(expect.objectContaining({ billingEntity: null }));
  });

  it('shows the tax_unavailable copy and charges nothing', async () => {
    mockStartPurchaseAction.mockResolvedValue({ ok: false, error: 'tax_unavailable' });
    const { onComplete, onCardDeclined } = renderAction({});

    await userEvent.click(screen.getByRole('button', { name: /Pay/i }));

    expect(await screen.findByRole('alert')).toHaveTextContent(
      /Top-ups are paused for your company/i
    );
    expect(mockConfirmPayment).not.toHaveBeenCalled();
    expect(onComplete).not.toHaveBeenCalled();
    expect(onCardDeclined).not.toHaveBeenCalled();
    expect(mockRefresh).not.toHaveBeenCalled();
  });

  it('on tax_changed keeps the message, rotates the request id and refreshes the preview', async () => {
    mockStartPurchaseAction.mockResolvedValue({ ok: false, error: 'tax_changed' });
    const { onComplete, onCardDeclined } = renderAction({});

    await userEvent.click(screen.getByRole('button', { name: /Pay/i }));

    expect(await screen.findByRole('alert')).toHaveTextContent(/Tax for this top-up changed/i);
    expect(mockConfirmPayment).not.toHaveBeenCalled();
    expect(onComplete).not.toHaveBeenCalled();
    expect(onCardDeclined).toHaveBeenCalledTimes(1);
    expect(mockRefresh).toHaveBeenCalledTimes(1);
  });

  // ── The <Elements> hoist regression test ──────────────────────────────────

  it('renders an ENABLED Pay button — i.e. useStripe() resolved from the hoisted provider', () => {
    renderAction({});
    // A `useStripe()` returning null (the failure mode of a bad hoist) disables Pay forever and
    // silently. This asserts the button is live where it now lives — the summary rail.
    expect(screen.getByRole('button', { name: /Pay A\$1,000/i })).toBeEnabled();
  });

  // ── Saved-card path ───────────────────────────────────────────────────────

  it('does NOT submit an Element on the saved-card path and completes straight away', async () => {
    mockStartPurchaseAction.mockResolvedValue({
      ok: true,
      outcome: 'complete',
      paymentIntentId: 'pi_saved',
      mandate: { outcome: 'not_required' },
      walletId: 'wallet-1',
    });
    const { onComplete } = renderAction({
      paymentMethodSource: 'saved_card',
      lowBalanceMode: 'notify_only',
    });

    await userEvent.click(screen.getByRole('button', { name: /Pay/i }));

    await waitFor(() => expect(onComplete).toHaveBeenCalled());
    // There is no Element to submit, and the browser never confirms a PI it did not create.
    expect(mockSubmit).not.toHaveBeenCalled();
    expect(mockConfirmPayment).not.toHaveBeenCalled();
    expect(mockStartPurchaseAction).toHaveBeenCalledWith(
      expect.objectContaining({ paymentMethodSource: 'saved_card' })
    );
  });

  it('runs 3DS via handleNextAction on requires_action, then completes', async () => {
    mockStartPurchaseAction.mockResolvedValue({
      ok: true,
      outcome: 'requires_action',
      clientSecret: 'pi_3ds_secret',
      paymentIntentId: 'pi_saved',
      mandate: { outcome: 'not_required' },
      walletId: 'wallet-1',
    });
    const { onComplete } = renderAction({
      paymentMethodSource: 'saved_card',
      lowBalanceMode: 'notify_only',
    });

    await userEvent.click(screen.getByRole('button', { name: /Pay/i }));

    await waitFor(() => expect(onComplete).toHaveBeenCalled());
    expect(mockHandleNextAction).toHaveBeenCalledWith({ clientSecret: 'pi_3ds_secret' });
    expect(mockConfirmPayment).not.toHaveBeenCalled();
  });

  // ── BAL-515: a failed / abandoned / replayed 3DS must ROTATE the key ────────

  it('fires onCardDeclined when the saved-card 3DS challenge FAILS with a card_error, so the key rotates', async () => {
    // ⚠ A `requires_action` answer is a CACHED 200 against the purchase idempotency key exactly
    // as a 402 decline is. Without the rotation the next Pay press REPLAYS the stale
    // `requires_action` for 24h and the issuer is never contacted again. A `card_error` is the
    // DEFINITE non-completion that rotation is for: Stripe.js is saying the issuer refused the
    // authentication, so nothing was charged and the cached answer on this key is worthless.
    mockStartPurchaseAction.mockResolvedValue({
      ok: true,
      outcome: 'requires_action',
      clientSecret: 'pi_3ds_secret',
      paymentIntentId: 'pi_saved',
      mandate: { outcome: 'not_required' },
      walletId: 'wallet-1',
    });
    mockHandleNextAction.mockResolvedValue({
      error: { type: 'card_error', message: 'Authentication failed.' },
    });
    const { onCardDeclined, onComplete } = renderAction({ paymentMethodSource: 'saved_card' });

    await userEvent.click(screen.getByRole('button', { name: /Pay/i }));

    expect(await screen.findByRole('alert')).toHaveTextContent(/Authentication failed/i);
    expect(onCardDeclined).toHaveBeenCalled();
    expect(onComplete).not.toHaveBeenCalled();
    // A definite non-completion needs no retrieve — rotating on it is provably safe.
    expect(mockRetrievePaymentIntent).not.toHaveBeenCalled();
  });

  it('rotates on a client-side validation_error too (the request never left the browser)', async () => {
    mockStartPurchaseAction.mockResolvedValue({
      ok: true,
      outcome: 'requires_action',
      clientSecret: 'pi_3ds_secret',
      paymentIntentId: 'pi_saved',
      mandate: { outcome: 'not_required' },
      walletId: 'wallet-1',
    });
    mockHandleNextAction.mockResolvedValue({
      error: { type: 'validation_error', message: 'Your card number is incomplete.' },
    });
    const { onCardDeclined } = renderAction({ paymentMethodSource: 'saved_card' });

    await userEvent.click(screen.getByRole('button', { name: /Pay/i }));

    expect(await screen.findByRole('alert')).toHaveTextContent(/card number is incomplete/i);
    expect(onCardDeclined).toHaveBeenCalled();
    expect(mockRetrievePaymentIntent).not.toHaveBeenCalled();
  });

  it('does NOT rotate on an api_connection_error whose intent ALREADY SUCCEEDED (the second-charge bug)', async () => {
    // ⚠⚠ THE HIGH-SEVERITY DEFECT THIS PINS. The `{ error }` RETURN arm used to call
    // `onCardDeclined()` for ANY error type. An `api_connection_error` can be raised AFTER the
    // challenge completed — the socket dropped on the way back — and on the saved-card path the
    // api has ALREADY confirmed the PaymentIntent, so the card IS charged. Rotating
    // `clientRequestId` there changes the server-side purchase idempotency key, so one further
    // Pay press mints a SECOND real PaymentIntent, taken from a buyer told nothing went through.
    // "Stripe returned an error" is not "the card was not charged": ask Stripe which it was.
    mockStartPurchaseAction.mockResolvedValue({
      ok: true,
      outcome: 'requires_action',
      clientSecret: 'pi_3ds_secret',
      paymentIntentId: 'pi_saved',
      mandate: { outcome: 'not_required' },
      walletId: 'wallet-1',
    });
    mockHandleNextAction.mockResolvedValue({
      error: { type: 'api_connection_error', message: 'A network error occurred.' },
    });
    mockRetrievePaymentIntent.mockResolvedValue({ paymentIntent: { status: 'succeeded' } });
    const { onCardDeclined, onComplete } = renderAction({ paymentMethodSource: 'saved_card' });

    await userEvent.click(screen.getByRole('button', { name: /Pay/i }));

    await waitFor(() => expect(onComplete).toHaveBeenCalled());
    expect(mockRetrievePaymentIntent).toHaveBeenCalledWith('pi_3ds_secret');
    expect(onCardDeclined).not.toHaveBeenCalled();
    // And it must not have claimed a failure at all — the purchase is done.
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(onComplete).toHaveBeenCalledWith(
      expect.objectContaining({ paymentIntentId: 'pi_saved' })
    );
  });

  it('does NOT rotate on an api_error whose intent is `processing` (the webhook credits it)', async () => {
    mockStartPurchaseAction.mockResolvedValue({
      ok: true,
      outcome: 'requires_action',
      clientSecret: 'pi_3ds_secret',
      paymentIntentId: 'pi_saved',
      mandate: { outcome: 'not_required' },
      walletId: 'wallet-1',
    });
    mockHandleNextAction.mockResolvedValue({
      error: { type: 'api_error', message: 'An error occurred.' },
    });
    mockRetrievePaymentIntent.mockResolvedValue({ paymentIntent: { status: 'processing' } });
    const { onCardDeclined, onComplete } = renderAction({ paymentMethodSource: 'saved_card' });

    await userEvent.click(screen.getByRole('button', { name: /Pay/i }));

    await waitFor(() => expect(onComplete).toHaveBeenCalled());
    expect(onCardDeclined).not.toHaveBeenCalled();
  });

  it('DOES rotate on an api_connection_error once the retrieve PROVES the intent is unpaid', async () => {
    // The rule is "let the true status decide", not "never rotate on a connection error". A
    // provably-unpaid intent still holds a worthless cached answer on the key.
    mockStartPurchaseAction.mockResolvedValue({
      ok: true,
      outcome: 'requires_action',
      clientSecret: 'pi_3ds_secret',
      paymentIntentId: 'pi_saved',
      mandate: { outcome: 'not_required' },
      walletId: 'wallet-1',
    });
    mockHandleNextAction.mockResolvedValue({
      error: { type: 'api_connection_error', message: 'A network error occurred.' },
    });
    mockRetrievePaymentIntent.mockResolvedValue({
      paymentIntent: { status: 'requires_payment_method' },
    });
    const { onCardDeclined, onComplete } = renderAction({ paymentMethodSource: 'saved_card' });

    await userEvent.click(screen.getByRole('button', { name: /Pay/i }));

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(/check your balance before trying again/i);
    expect(alert).not.toHaveTextContent(/no charge was made/i);
    expect(onCardDeclined).toHaveBeenCalled();
    expect(onComplete).not.toHaveBeenCalled();
  });

  it('FAILS CLOSED on an api_connection_error when the retrieve is ALSO unreadable (no rotation)', async () => {
    // Two ambiguities do not make a certainty. An unresolvable outcome must not rotate: a stale
    // replayed key costs a retry, a rotated key on an already-paid intent costs real money.
    mockStartPurchaseAction.mockResolvedValue({
      ok: true,
      outcome: 'requires_action',
      clientSecret: 'pi_3ds_secret',
      paymentIntentId: 'pi_saved',
      mandate: { outcome: 'not_required' },
      walletId: 'wallet-1',
    });
    mockHandleNextAction.mockResolvedValue({
      error: { type: 'rate_limit_error', message: 'Too many requests.' },
    });
    mockRetrievePaymentIntent.mockResolvedValue({ error: { message: 'unreadable' } });
    const { onCardDeclined, onComplete } = renderAction({ paymentMethodSource: 'saved_card' });

    await userEvent.click(screen.getByRole('button', { name: /Pay/i }));

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(/check your balance before trying again/i);
    expect(alert).not.toHaveTextContent(/no charge was made/i);
    expect(onCardDeclined).not.toHaveBeenCalled();
    expect(onComplete).not.toHaveBeenCalled();
  });

  it('rotates and surfaces an error when handleNextAction REJECTS on a PROVABLY UNPAID intent', async () => {
    // `handleNextAction` THROWS when the intent is not in `requires_action`. Unhandled, the
    // rejection escaped into `handlePayClick`'s `.catch(() => undefined)` and left the button on
    // "Processing…" forever, with no alert and no completion. When the retrieve proves the intent
    // is still unpaid, rotating is right: the cached answer on this key is worthless.
    mockStartPurchaseAction.mockResolvedValue({
      ok: true,
      outcome: 'requires_action',
      clientSecret: 'pi_3ds_secret',
      paymentIntentId: 'pi_saved',
      mandate: { outcome: 'not_required' },
      walletId: 'wallet-1',
    });
    mockHandleNextAction.mockRejectedValue(
      new Error('This PaymentIntent does not require any action')
    );
    mockRetrievePaymentIntent.mockResolvedValue({
      paymentIntent: { status: 'requires_payment_method' },
    });
    const { onCardDeclined, onComplete } = renderAction({ paymentMethodSource: 'saved_card' });

    await userEvent.click(screen.getByRole('button', { name: /Pay/i }));

    const alert = await screen.findByRole('alert');
    // ⚠ THE COPY IS THE ASSERTION, not the existence of an alert. On this path the api already
    // confirmed the PaymentIntent, so the default "no charge was made" would be a claim about the
    // buyer's money that this component cannot make.
    expect(alert).not.toHaveTextContent(/no charge was made/i);
    expect(alert).toHaveTextContent(/check your balance before trying again/i);
    expect(mockRetrievePaymentIntent).toHaveBeenCalledWith('pi_3ds_secret');
    expect(onCardDeclined).toHaveBeenCalled();
    expect(onComplete).not.toHaveBeenCalled();
    // Back to idle — the button must not be stranded on "Processing…".
    expect(screen.getByRole('button', { name: /Pay/i })).not.toBeDisabled();
  });

  it('does NOT rotate and does NOT claim "no charge was made" when the intent ALREADY SUCCEEDED', async () => {
    // ⚠⚠ THE DOUBLE-CHARGE THIS PREVENTS. `handleNextAction` rejects on a REPLAYED, already-paid
    // intent. Treating that as a failure both (a) told the buyer "no charge was made" about a card
    // that HAD been charged, and (b) rotated `clientRequestId` — which changes the server-side
    // purchase idempotency key, so one further Pay press mints a SECOND PaymentIntent that the api
    // confirms: a second real charge. The completion path must simply take over instead.
    mockStartPurchaseAction.mockResolvedValue({
      ok: true,
      outcome: 'requires_action',
      clientSecret: 'pi_3ds_secret',
      paymentIntentId: 'pi_saved',
      mandate: { outcome: 'not_required' },
      walletId: 'wallet-1',
    });
    mockHandleNextAction.mockRejectedValue(
      new Error('This PaymentIntent does not require any action')
    );
    mockRetrievePaymentIntent.mockResolvedValue({ paymentIntent: { status: 'succeeded' } });
    const { onCardDeclined, onComplete } = renderAction({ paymentMethodSource: 'saved_card' });

    await userEvent.click(screen.getByRole('button', { name: /Pay/i }));

    await waitFor(() => expect(onComplete).toHaveBeenCalled());
    expect(onCardDeclined).not.toHaveBeenCalled();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(onComplete).toHaveBeenCalledWith(
      expect.objectContaining({ paymentIntentId: 'pi_saved' })
    );
  });

  it('treats a `processing` replayed intent as done too (the webhook credits it)', async () => {
    mockStartPurchaseAction.mockResolvedValue({
      ok: true,
      outcome: 'requires_action',
      clientSecret: 'pi_3ds_secret',
      paymentIntentId: 'pi_saved',
      mandate: { outcome: 'not_required' },
      walletId: 'wallet-1',
    });
    mockHandleNextAction.mockRejectedValue(new Error('does not require any action'));
    mockRetrievePaymentIntent.mockResolvedValue({ paymentIntent: { status: 'processing' } });
    const { onCardDeclined, onComplete } = renderAction({ paymentMethodSource: 'saved_card' });

    await userEvent.click(screen.getByRole('button', { name: /Pay/i }));

    await waitFor(() => expect(onComplete).toHaveBeenCalled());
    expect(onCardDeclined).not.toHaveBeenCalled();
  });

  it.each([
    ['the retrieve returns an error', { error: { message: 'network' } }],
    ['the retrieve returns nothing usable', {}],
  ])('FAILS CLOSED (no rotation) when %s', async (_label, retrieveResult) => {
    // ⚠ THE TWO FAILURE MODES ARE NOT SYMMETRIC. A stale replayed key costs the buyer a repeated
    // no-op they can clear with a refresh; a rotated key on an intent that may already be paid
    // costs them a second real charge. So an unresolvable outcome shows the ambiguous copy and
    // rotates nothing.
    mockStartPurchaseAction.mockResolvedValue({
      ok: true,
      outcome: 'requires_action',
      clientSecret: 'pi_3ds_secret',
      paymentIntentId: 'pi_saved',
      mandate: { outcome: 'not_required' },
      walletId: 'wallet-1',
    });
    mockHandleNextAction.mockRejectedValue(new Error('does not require any action'));
    mockRetrievePaymentIntent.mockResolvedValue(retrieveResult);
    const { onCardDeclined, onComplete } = renderAction({ paymentMethodSource: 'saved_card' });

    await userEvent.click(screen.getByRole('button', { name: /Pay/i }));

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(/check your balance before trying again/i);
    expect(alert).not.toHaveTextContent(/no charge was made/i);
    expect(onCardDeclined).not.toHaveBeenCalled();
    expect(onComplete).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: /Pay/i })).not.toBeDisabled();
  });

  it('FAILS CLOSED (no rotation) when the retrieve itself REJECTS', async () => {
    mockStartPurchaseAction.mockResolvedValue({
      ok: true,
      outcome: 'requires_action',
      clientSecret: 'pi_3ds_secret',
      paymentIntentId: 'pi_saved',
      mandate: { outcome: 'not_required' },
      walletId: 'wallet-1',
    });
    mockHandleNextAction.mockRejectedValue(new Error('does not require any action'));
    mockRetrievePaymentIntent.mockRejectedValue(new Error('offline'));
    const { onCardDeclined, onComplete } = renderAction({ paymentMethodSource: 'saved_card' });

    await userEvent.click(screen.getByRole('button', { name: /Pay/i }));

    expect(await screen.findByRole('alert')).toHaveTextContent(
      /check your balance before trying again/i
    );
    expect(onCardDeclined).not.toHaveBeenCalled();
    expect(onComplete).not.toHaveBeenCalled();
  });

  it('treats a non-succeeded PaymentIntent with NO error as a failure (an abandoned challenge)', async () => {
    mockStartPurchaseAction.mockResolvedValue({
      ok: true,
      outcome: 'requires_action',
      clientSecret: 'pi_3ds_secret',
      paymentIntentId: 'pi_saved',
      mandate: { outcome: 'not_required' },
      walletId: 'wallet-1',
    });
    mockHandleNextAction.mockResolvedValue({ paymentIntent: { status: 'requires_action' } });
    const { onCardDeclined, onComplete } = renderAction({ paymentMethodSource: 'saved_card' });

    await userEvent.click(screen.getByRole('button', { name: /Pay/i }));

    const alert = await screen.findByRole('alert');
    // The status is provably unpaid, so rotating is right — but the copy still may not claim
    // nothing was charged: the api confirmed this PaymentIntent server-side.
    expect(alert).toHaveTextContent(/check your balance before trying again/i);
    expect(alert).not.toHaveTextContent(/no charge was made/i);
    expect(onCardDeclined).toHaveBeenCalled();
    expect(onComplete).not.toHaveBeenCalled();
  });

  it('still completes on a `processing` PaymentIntent (the webhook credits it)', async () => {
    mockStartPurchaseAction.mockResolvedValue({
      ok: true,
      outcome: 'requires_action',
      clientSecret: 'pi_3ds_secret',
      paymentIntentId: 'pi_saved',
      mandate: { outcome: 'not_required' },
      walletId: 'wallet-1',
    });
    mockHandleNextAction.mockResolvedValue({ paymentIntent: { status: 'processing' } });
    const { onCardDeclined, onComplete } = renderAction({ paymentMethodSource: 'saved_card' });

    await userEvent.click(screen.getByRole('button', { name: /Pay/i }));

    await waitFor(() => expect(onComplete).toHaveBeenCalled());
    expect(onCardDeclined).not.toHaveBeenCalled();
  });

  it('never falls back to "no charge was made" when the 3DS error carries NO message', async () => {
    // ⚠ THE FALLBACK IS THE BUG SURFACE. Stripe usually supplies a message, so `?? null` here
    // looks harmless — until it does not, and the buyer is told nothing was charged on the one
    // path where the api has already created AND confirmed the PaymentIntent.
    mockStartPurchaseAction.mockResolvedValue({
      ok: true,
      outcome: 'requires_action',
      clientSecret: 'pi_3ds_secret',
      paymentIntentId: 'pi_saved',
      mandate: { outcome: 'not_required' },
      walletId: 'wallet-1',
    });
    mockHandleNextAction.mockResolvedValue({ error: { type: 'card_error' } });
    const { onCardDeclined } = renderAction({ paymentMethodSource: 'saved_card' });

    await userEvent.click(screen.getByRole('button', { name: /Pay/i }));

    const alert = await screen.findByRole('alert');
    expect(alert).not.toHaveTextContent(/no charge was made/i);
    expect(alert).toHaveTextContent(/check your balance before trying again/i);
    // A genuine 3DS error still rotates: the authentication did not complete, so the cached
    // `requires_action` on this key would otherwise be replayed for 24h without the issuer ever
    // being contacted again.
    expect(onCardDeclined).toHaveBeenCalled();
  });

  it('does not complete when the 3DS challenge fails', async () => {
    mockStartPurchaseAction.mockResolvedValue({
      ok: true,
      outcome: 'requires_action',
      clientSecret: 'pi_3ds_secret',
      paymentIntentId: 'pi_saved',
      mandate: { outcome: 'not_required' },
      walletId: 'wallet-1',
    });
    mockHandleNextAction.mockResolvedValue({
      error: { type: 'card_error', message: 'Authentication failed.' },
    });
    const { onComplete } = renderAction({ paymentMethodSource: 'saved_card' });

    await userEvent.click(screen.getByRole('button', { name: /Pay/i }));

    expect(await screen.findByRole('alert')).toHaveTextContent(/Authentication failed/i);
    expect(onComplete).not.toHaveBeenCalled();
  });

  it('counts a server-confirmed saved-card mandate as captured (outcome says so, nothing to do)', async () => {
    mockStartPurchaseAction.mockResolvedValue({
      ok: true,
      outcome: 'complete',
      paymentIntentId: 'pi_saved',
      // 'captured' = the api already confirmed it server-side; the webhook activates the wallet.
      mandate: { outcome: 'captured' },
      walletId: 'wallet-1',
    });
    const { onComplete } = renderAction({
      paymentMethodSource: 'saved_card',
      lowBalanceMode: 'keep_going',
    });

    await userEvent.click(screen.getByRole('button', { name: /Pay/i }));

    await waitFor(() => expect(onComplete).toHaveBeenCalled());
    expect(onComplete).toHaveBeenCalledWith(expect.objectContaining({ mandateCaptured: true }));
    expect(mockConfirmSetup).not.toHaveBeenCalled();
  });

  it('reports a FAILED saved-card mandate as NOT captured, so the receipt warns', async () => {
    // ⚠ The regression this pins: a failed mandate confirmation used to arrive as the same
    // `null` secret a SUCCESSFUL one did, and any null on the saved-card path was read as
    // "captured". The buyer was congratulated on automatic charging that was never set up.
    mockStartPurchaseAction.mockResolvedValue({
      ok: true,
      outcome: 'complete',
      paymentIntentId: 'pi_saved',
      mandate: { outcome: 'failed' },
      walletId: 'wallet-1',
    });
    const { onComplete } = renderAction({
      paymentMethodSource: 'saved_card',
      lowBalanceMode: 'keep_going',
    });

    await userEvent.click(screen.getByRole('button', { name: /Pay/i }));

    // The purchase still completes — the money already moved.
    await waitFor(() => expect(onComplete).toHaveBeenCalled());
    expect(onComplete).toHaveBeenCalledWith(expect.objectContaining({ mandateCaptured: false }));
    expect(mockHandleNextAction).not.toHaveBeenCalled();
    expect(mockConfirmSetup).not.toHaveBeenCalled();
  });

  it('does not count an untouched mandate (not_required) as captured', async () => {
    mockStartPurchaseAction.mockResolvedValue({
      ok: true,
      outcome: 'complete',
      paymentIntentId: 'pi_saved',
      mandate: { outcome: 'not_required' },
      walletId: 'wallet-1',
    });
    const { onComplete } = renderAction({
      paymentMethodSource: 'saved_card',
      lowBalanceMode: 'auto_topup',
    });

    await userEvent.click(screen.getByRole('button', { name: /Pay/i }));

    await waitFor(() => expect(onComplete).toHaveBeenCalled());
    expect(onComplete).toHaveBeenCalledWith(expect.objectContaining({ mandateCaptured: false }));
  });

  it('answers a saved-card mandate 3DS challenge with handleNextAction', async () => {
    mockStartPurchaseAction.mockResolvedValue({
      ok: true,
      outcome: 'complete',
      paymentIntentId: 'pi_saved',
      mandate: { outcome: 'requires_action', clientSecret: 'seti_3ds_secret' },
      walletId: 'wallet-1',
    });
    const { onComplete } = renderAction({
      paymentMethodSource: 'saved_card',
      lowBalanceMode: 'auto_topup',
    });

    await userEvent.click(screen.getByRole('button', { name: /Pay/i }));

    await waitFor(() => expect(onComplete).toHaveBeenCalled());
    expect(mockHandleNextAction).toHaveBeenCalledWith({ clientSecret: 'seti_3ds_secret' });
    expect(mockConfirmSetup).not.toHaveBeenCalled();
    expect(onComplete).toHaveBeenCalledWith(expect.objectContaining({ mandateCaptured: true }));
  });

  it('does NOT count an ABANDONED mandate 3DS as captured (no error, intent still requires_action)', async () => {
    // ⚠ Reading only `error` told a buyer whose mandate was never confirmed that automatic
    // charging was on: the receipt's warning was suppressed and the wallet stayed `pending` with
    // nothing to ever tell them. The purchase itself still completes — the money already moved.
    mockStartPurchaseAction.mockResolvedValue({
      ok: true,
      outcome: 'complete',
      paymentIntentId: 'pi_saved',
      mandate: { outcome: 'requires_action', clientSecret: 'seti_3ds_secret' },
      walletId: 'wallet-1',
    });
    mockHandleNextAction.mockResolvedValue({ setupIntent: { status: 'requires_action' } });
    const { onComplete } = renderAction({
      paymentMethodSource: 'saved_card',
      lowBalanceMode: 'auto_topup',
    });

    await userEvent.click(screen.getByRole('button', { name: /Pay/i }));

    await waitFor(() => expect(onComplete).toHaveBeenCalled());
    expect(onComplete).toHaveBeenCalledWith(expect.objectContaining({ mandateCaptured: false }));
  });

  it('does NOT count a REJECTED mandate 3DS as captured, and never fails the purchase', async () => {
    mockStartPurchaseAction.mockResolvedValue({
      ok: true,
      outcome: 'complete',
      paymentIntentId: 'pi_saved',
      mandate: { outcome: 'requires_action', clientSecret: 'seti_3ds_secret' },
      walletId: 'wallet-1',
    });
    mockHandleNextAction.mockRejectedValue(new Error('does not require any action'));
    const { onComplete } = renderAction({
      paymentMethodSource: 'saved_card',
      lowBalanceMode: 'auto_topup',
    });

    await userEvent.click(screen.getByRole('button', { name: /Pay/i }));

    await waitFor(() => expect(onComplete).toHaveBeenCalled());
    expect(onComplete).toHaveBeenCalledWith(expect.objectContaining({ mandateCaptured: false }));
  });

  // ── Decline ───────────────────────────────────────────────────────────────

  it('shows an inline alert AND a "Use a different card" affordance on a decline', async () => {
    mockStartPurchaseAction.mockResolvedValue({
      ok: false,
      error: 'card_declined',
      declineCode: 'insufficient_funds',
    });
    const { onUseDifferentCard } = renderAction({ paymentMethodSource: 'saved_card' });

    await userEvent.click(screen.getByRole('button', { name: /Pay/i }));

    expect(await screen.findByRole('alert')).toHaveTextContent(/declined/i);
    const escape = screen.getByRole('button', { name: /use a different card/i });
    await userEvent.click(escape);
    expect(onUseDifferentCard).toHaveBeenCalled();
    expect(track).toHaveBeenCalledWith(CREDIT_EVENTS.PURCHASE_DECLINED, {
      amount_minor: 100_000,
      decline_code: 'insufficient_funds',
      surface: 'billing',
    });
  });

  it('does NOT claim "no charge was made" on a saved-card generic failure (R14)', async () => {
    mockStartPurchaseAction.mockResolvedValue({ ok: false, error: 'saved_card_error' });
    renderAction({ paymentMethodSource: 'saved_card' });

    await userEvent.click(screen.getByRole('button', { name: /Pay/i }));

    const alert = await screen.findByRole('alert');
    // On this path the charge is attempted INSIDE the action, so the new-card copy would lie
    // about the buyer's money.
    expect(alert).not.toHaveTextContent(/no charge was made/i);
    expect(alert).toHaveTextContent(/check your balance before trying again/i);
  });

  it('fires onCardDeclined on a decline so the idempotency key rotates (no cached-402 replay)', async () => {
    // Stripe caches a 402 card_declined against the idempotency key for 24h — the endpoint DID
    // execute. Without rotation, pressing Pay again on the same configuration returns the
    // cached decline without contacting the issuer, making soft declines permanent.
    mockStartPurchaseAction.mockResolvedValue({
      ok: false,
      error: 'card_declined',
      declineCode: 'insufficient_funds',
    });
    const { onCardDeclined } = renderAction({ paymentMethodSource: 'saved_card' });

    await userEvent.click(screen.getByRole('button', { name: /Pay/i }));

    expect(onCardDeclined).toHaveBeenCalledTimes(1);
  });

  it('offers no "Use a different card" escape on a non-decline failure', async () => {
    mockStartPurchaseAction.mockResolvedValue({ ok: false, error: 'stripe_error' });
    renderAction({});

    await userEvent.click(screen.getByRole('button', { name: /Pay/i }));

    await screen.findByRole('alert');
    expect(screen.queryByRole('button', { name: /use a different card/i })).not.toBeInTheDocument();
  });

  // ── paymentIntentId threading ─────────────────────────────────────────────

  it.each([
    [
      'needs_client_confirmation',
      {
        ok: true,
        outcome: 'needs_client_confirmation',
        clientSecret: 'pi_secret',
        paymentIntentId: 'pi_new',
        mandate: { outcome: 'not_required' },
        walletId: 'wallet-1',
      },
      'pi_new',
      'new_card' as const,
    ],
    [
      'complete',
      {
        ok: true,
        outcome: 'complete',
        paymentIntentId: 'pi_complete',
        mandate: { outcome: 'not_required' },
        walletId: 'wallet-1',
      },
      'pi_complete',
      'saved_card' as const,
    ],
    [
      'requires_action',
      {
        ok: true,
        outcome: 'requires_action',
        clientSecret: 'pi_3ds_secret',
        paymentIntentId: 'pi_3ds',
        mandate: { outcome: 'not_required' },
        walletId: 'wallet-1',
      },
      'pi_3ds',
      'saved_card' as const,
    ],
  ])(
    'carries paymentIntentId to onComplete on the %s arm',
    async (_label, startResult, expectedId, source) => {
      // ⚠ THE REGRESSION THIS PINS: the id was already on all three `ok` arms and this handler
      // threw it away, leaving the receipt with no way to ask the wallet whether the credit
      // landed — so it asserted an arithmetic balance instead.
      mockStartPurchaseAction.mockResolvedValue(startResult);
      const { onComplete } = renderAction({
        paymentMethodSource: source,
        lowBalanceMode: 'notify_only',
      });

      await userEvent.click(screen.getByRole('button', { name: /Pay/i }));

      await waitFor(() => expect(onComplete).toHaveBeenCalled());
      expect(onComplete).toHaveBeenCalledWith(
        expect.objectContaining({ paymentIntentId: expectedId })
      );
    }
  );

  // ── Analytics + disabled ──────────────────────────────────────────────────

  it('tags the purchase-started event with the payment-method source', async () => {
    renderAction({ paymentMethodSource: 'new_card', lowBalanceMode: 'notify_only' });

    await userEvent.click(screen.getByRole('button', { name: /Pay/i }));

    expect(track).toHaveBeenCalledWith(
      CREDIT_EVENTS.PURCHASE_STARTED,
      expect.objectContaining({
        payment_method_source: 'new_card',
        funding_method: 'card',
        surface: 'billing',
      })
    );
  });

  it('disables Pay when the composer reports an invalid configuration', () => {
    renderAction({ disabled: true });
    expect(screen.getByRole('button', { name: /Pay/i })).toBeDisabled();
  });

  it('keeps the Payment Element amount in sync as the amount changes', () => {
    renderAction({});
    expect(mockUpdate).toHaveBeenCalledWith({ amount: 100_000 });
  });

  // ── BAL-529 §G — bind PayAction's new_card mandate arm ────────────────────

  it('§G — records the SetupIntent binding before confirming the new-card mandate', async () => {
    mockStartPurchaseAction.mockResolvedValue({
      ok: true,
      outcome: 'needs_client_confirmation',
      clientSecret: 'pi_secret',
      paymentIntentId: 'pi_1',
      mandate: {
        outcome: 'requires_action',
        clientSecret: 'seti_secret',
        setupIntentId: 'seti_topup',
      },
      walletId: 'wallet-1',
    });
    // Models the redirect: confirmSetup never resolves inline (the page is about to navigate).
    mockConfirmSetup.mockReturnValue(new Promise(() => undefined));

    renderAction({ lowBalanceMode: 'keep_going' });
    await userEvent.click(screen.getByRole('button', { name: /Pay/i }));

    await waitFor(() =>
      expect(globalThis.sessionStorage.getItem(SETUP_INTENT_KEY)).toBe('seti_topup')
    );
  });

  it('§G — confirmSetup return_url is origin+pathname ONLY, even when the address bar already carries a crafted setup_intent', async () => {
    globalThis.history.replaceState(
      {},
      '',
      '/billing/top-up?setup_intent=seti_evil&setup_intent_client_secret=seti_evil_secret'
    );

    renderAction({ lowBalanceMode: 'keep_going' });
    await userEvent.click(screen.getByRole('button', { name: /Pay/i }));

    await waitFor(() => expect(mockConfirmSetup).toHaveBeenCalled());
    expect(mockConfirmSetup).toHaveBeenCalledWith(
      expect.objectContaining({
        confirmParams: expect.objectContaining({
          return_url: 'http://localhost:3000/billing/top-up',
        }),
      })
    );
  });

  it('§G — an INLINE confirmSetup (no redirect) clears the binding again', async () => {
    mockStartPurchaseAction.mockResolvedValue({
      ok: true,
      outcome: 'needs_client_confirmation',
      clientSecret: 'pi_secret',
      paymentIntentId: 'pi_1',
      mandate: {
        outcome: 'requires_action',
        clientSecret: 'seti_secret',
        setupIntentId: 'seti_topup',
      },
      walletId: 'wallet-1',
    });
    mockConfirmSetup.mockResolvedValue({}); // resolves inline — no redirect happened

    const { onComplete } = renderAction({ lowBalanceMode: 'keep_going' });
    await userEvent.click(screen.getByRole('button', { name: /Pay/i }));

    await waitFor(() => expect(onComplete).toHaveBeenCalled());
    expect(globalThis.sessionStorage.getItem(SETUP_INTENT_KEY)).toBeNull();
  });

  it('§G — a saved-card requires_action mandate (setupIntentId null) writes NO binding', async () => {
    mockStartPurchaseAction.mockResolvedValue({
      ok: true,
      outcome: 'needs_client_confirmation',
      clientSecret: 'pi_secret',
      paymentIntentId: 'pi_1',
      mandate: { outcome: 'requires_action', clientSecret: 'seti_secret', setupIntentId: null },
      walletId: 'wallet-1',
    });
    // Held pending so the assertion below runs BEFORE `forgetSetupIntent()` (the writer-is-the-
    // clearer rule) would clear the slot regardless — that would make this assertion vacuous.
    let resolveConfirmSetup: (value: Record<string, never>) => void = () => undefined;
    mockConfirmSetup.mockImplementation(
      () =>
        new Promise<Record<string, never>>((resolve) => {
          resolveConfirmSetup = resolve;
        })
    );

    renderAction({ lowBalanceMode: 'keep_going' });
    await userEvent.click(screen.getByRole('button', { name: /Pay/i }));

    await waitFor(() => expect(mockConfirmSetup).toHaveBeenCalled());
    expect(globalThis.sessionStorage.getItem(SETUP_INTENT_KEY)).toBeNull();

    resolveConfirmSetup({});
  });

  it('§G — confirmPayment return_url is origin+pathname ONLY', async () => {
    globalThis.history.replaceState(
      {},
      '',
      '/billing/top-up?payment_intent=pi_evil&payment_intent_client_secret=pi_evil_secret'
    );

    renderAction({ lowBalanceMode: 'keep_going' });
    await userEvent.click(screen.getByRole('button', { name: /Pay/i }));

    await waitFor(() => expect(mockConfirmPayment).toHaveBeenCalled());
    expect(mockConfirmPayment).toHaveBeenCalledWith(
      expect.objectContaining({
        confirmParams: { return_url: 'http://localhost:3000/billing/top-up' },
      })
    );
  });
  // ── Surface, labels, gating and failure reasons (inline funding reuse) ──────

  describe('extension props', () => {
    it('stamps the host surface on the started and declined events', async () => {
      mockStartPurchaseAction.mockResolvedValue({
        ok: false,
        error: 'card_declined',
        declineCode: 'insufficient_funds',
      });
      renderAction({ extra: { surface: 'booking' } });

      await userEvent.click(screen.getByRole('button', { name: /Pay/i }));

      await screen.findByRole('alert');
      expect(track).toHaveBeenCalledWith(
        CREDIT_EVENTS.PURCHASE_STARTED,
        expect.objectContaining({ surface: 'booking' })
      );
      expect(track).toHaveBeenCalledWith(CREDIT_EVENTS.PURCHASE_DECLINED, {
        amount_minor: 100_000,
        decline_code: 'insufficient_funds',
        surface: 'booking',
      });
    });

    it('omits low_balance_mode from the started event when no mode is passed', async () => {
      renderAction({ extra: { lowBalanceMode: undefined, surface: 'booking' } });

      await userEvent.click(screen.getByRole('button', { name: /Pay/i }));

      const started = vi
        .mocked(track)
        .mock.calls.find(([e]) => e === CREDIT_EVENTS.PURCHASE_STARTED);
      expect(started).toBeDefined();
      expect(started?.[1]).not.toHaveProperty('low_balance_mode');
    });

    it('keeps low_balance_mode on the started event when a mode is passed', async () => {
      renderAction({ lowBalanceMode: 'auto_topup' });

      await userEvent.click(screen.getByRole('button', { name: /Pay/i }));

      expect(track).toHaveBeenCalledWith(
        CREDIT_EVENTS.PURCHASE_STARTED,
        expect.objectContaining({ low_balance_mode: 'auto_topup' })
      );
    });

    it('renders the idle label in place of Pay {amount}', () => {
      renderAction({ extra: { idleLabel: 'Pay and book' } });
      expect(screen.getByRole('button', { name: /Pay and book/ })).toBeInTheDocument();
      expect(screen.queryByText(/A\$1,000/)).not.toBeInTheDocument();
    });

    it('renders the processing label while the charge is in flight', async () => {
      mockStartPurchaseAction.mockReturnValue(new Promise(() => undefined));
      renderAction({ extra: { processingLabel: 'Paying…' } });

      await userEvent.click(screen.getByRole('button', { name: /Pay/i }));

      expect(await screen.findByRole('button', { name: /Paying…/ })).toBeDisabled();
    });

    it('abandons the press when beforeStart returns false: no event, no charge', async () => {
      const beforeStart = vi.fn(() => false);
      const { onComplete } = renderAction({ extra: { beforeStart } });

      await userEvent.click(screen.getByRole('button', { name: /Pay/i }));

      expect(beforeStart).toHaveBeenCalledTimes(1);
      expect(mockStartPurchaseAction).not.toHaveBeenCalled();
      expect(mockSubmit).not.toHaveBeenCalled();
      expect(track).not.toHaveBeenCalled();
      expect(onComplete).not.toHaveBeenCalled();
    });

    it('reports the processing state to the host and clears it when the attempt fails', async () => {
      mockStartPurchaseAction.mockResolvedValue({ ok: false, error: 'stripe_error' });
      const onProcessingChange = vi.fn();
      renderAction({ extra: { onProcessingChange } });
      expect(onProcessingChange).toHaveBeenLastCalledWith(false);

      await userEvent.click(screen.getByRole('button', { name: /Pay/i }));

      await waitFor(() => expect(onProcessingChange).toHaveBeenCalledWith(true));
      await waitFor(() => expect(onProcessingChange).toHaveBeenLastCalledWith(false));
    });

    it('proceeds when beforeStart returns true', async () => {
      const beforeStart = vi.fn(() => true);
      const { onComplete } = renderAction({ extra: { beforeStart } });

      await userEvent.click(screen.getByRole('button', { name: /Pay/i }));

      await waitFor(() => expect(onComplete).toHaveBeenCalled());
      expect(mockStartPurchaseAction).toHaveBeenCalledTimes(1);
    });

    describe('onFailure reasons', () => {
      it('start card_declined -> declined', async () => {
        mockStartPurchaseAction.mockResolvedValue({ ok: false, error: 'card_declined' });
        const onFailure = vi.fn();
        renderAction({ paymentMethodSource: 'saved_card', extra: { onFailure } });

        await userEvent.click(screen.getByRole('button', { name: /Pay/i }));

        await screen.findByRole('alert');
        expect(onFailure).toHaveBeenCalledTimes(1);
        expect(onFailure).toHaveBeenCalledWith('declined');
      });

      it.each([
        'stripe_error',
        'saved_card_error',
        'invalid_input',
        'settlement_outstanding',
        'card_change_refused',
      ])('start %s -> error', async (code) => {
        mockStartPurchaseAction.mockResolvedValue({ ok: false, error: code });
        const onFailure = vi.fn();
        renderAction({ extra: { onFailure } });

        await userEvent.click(screen.getByRole('button', { name: /Pay/i }));

        await screen.findByRole('alert');
        expect(onFailure).toHaveBeenCalledTimes(1);
        expect(onFailure).toHaveBeenCalledWith('error');
      });

      it('new-card card_error -> declined', async () => {
        mockConfirmPayment.mockResolvedValue({
          error: { type: 'card_error', code: 'card_declined', message: 'Declined.' },
        });
        const onFailure = vi.fn();
        renderAction({ extra: { onFailure } });

        await userEvent.click(screen.getByRole('button', { name: /Pay/i }));

        await screen.findByRole('alert');
        expect(onFailure).toHaveBeenCalledExactlyOnceWith('declined');
      });

      it('new-card payment_intent_authentication_failure -> auth_failed', async () => {
        mockConfirmPayment.mockResolvedValue({
          error: {
            type: 'card_error',
            code: 'payment_intent_authentication_failure',
            message: 'Unable to authenticate.',
          },
        });
        const onFailure = vi.fn();
        renderAction({ extra: { onFailure } });

        await userEvent.click(screen.getByRole('button', { name: /Pay/i }));

        await screen.findByRole('alert');
        expect(onFailure).toHaveBeenCalledExactlyOnceWith('auth_failed');
      });

      it('new-card non-card error type -> error', async () => {
        mockConfirmPayment.mockResolvedValue({
          error: { type: 'api_connection_error', message: 'Network down.' },
        });
        const onFailure = vi.fn();
        renderAction({ extra: { onFailure } });

        await userEvent.click(screen.getByRole('button', { name: /Pay/i }));

        await screen.findByRole('alert');
        expect(onFailure).toHaveBeenCalledExactlyOnceWith('error');
      });

      it('new-card status that is not succeeded -> error', async () => {
        mockConfirmPayment.mockResolvedValue({
          paymentIntent: { status: 'requires_action', payment_method: 'pm_123' },
        });
        const onFailure = vi.fn();
        renderAction({ extra: { onFailure } });

        await userEvent.click(screen.getByRole('button', { name: /Pay/i }));

        await screen.findByRole('alert');
        expect(onFailure).toHaveBeenCalledExactlyOnceWith('error');
      });

      it('saved-card definite 3DS card_error -> auth_failed', async () => {
        mockStartPurchaseAction.mockResolvedValue({
          ok: true,
          outcome: 'requires_action',
          clientSecret: 'pi_3ds_secret',
          paymentIntentId: 'pi_3ds',
          mandate: { outcome: 'not_required' },
          walletId: 'wallet-1',
        });
        mockHandleNextAction.mockResolvedValue({
          error: { type: 'card_error', message: 'Unable to authenticate your payment method' },
        });
        const onFailure = vi.fn();
        renderAction({ paymentMethodSource: 'saved_card', extra: { onFailure } });

        await userEvent.click(screen.getByRole('button', { name: /Pay/i }));

        await screen.findByRole('alert');
        expect(onFailure).toHaveBeenCalledExactlyOnceWith('auth_failed');
      });

      it('saved-card ambiguous 3DS error that retrieves as unpaid -> error, with the ambiguous copy', async () => {
        mockStartPurchaseAction.mockResolvedValue({
          ok: true,
          outcome: 'requires_action',
          clientSecret: 'pi_3ds_secret',
          paymentIntentId: 'pi_3ds',
          mandate: { outcome: 'not_required' },
          walletId: 'wallet-1',
        });
        mockHandleNextAction.mockResolvedValue({
          error: { type: 'api_connection_error', message: 'socket' },
        });
        const onFailure = vi.fn();
        renderAction({
          paymentMethodSource: 'saved_card',
          extra: { onFailure, errorCopy: { declined: 'D', auth_failed: 'A' } },
        });

        await userEvent.click(screen.getByRole('button', { name: /Pay/i }));

        const alert = await screen.findByRole('alert');
        expect(onFailure).toHaveBeenCalledExactlyOnceWith('error');
        expect(alert).toHaveTextContent(/check your balance before trying again/i);
      });

      it('saved-card unreadable intent after a rejection -> error', async () => {
        mockStartPurchaseAction.mockResolvedValue({
          ok: true,
          outcome: 'requires_action',
          clientSecret: 'pi_3ds_secret',
          paymentIntentId: 'pi_3ds',
          mandate: { outcome: 'not_required' },
          walletId: 'wallet-1',
        });
        mockHandleNextAction.mockRejectedValue(new Error('does not require any action'));
        mockRetrievePaymentIntent.mockResolvedValue({ error: { message: 'unreadable' } });
        const onFailure = vi.fn();
        renderAction({ paymentMethodSource: 'saved_card', extra: { onFailure } });

        await userEvent.click(screen.getByRole('button', { name: /Pay/i }));

        await screen.findByRole('alert');
        expect(onFailure).toHaveBeenCalledExactlyOnceWith('error');
      });

      it('saved-card non-succeeded intent with no error -> error', async () => {
        mockStartPurchaseAction.mockResolvedValue({
          ok: true,
          outcome: 'requires_action',
          clientSecret: 'pi_3ds_secret',
          paymentIntentId: 'pi_3ds',
          mandate: { outcome: 'not_required' },
          walletId: 'wallet-1',
        });
        mockHandleNextAction.mockResolvedValue({ paymentIntent: { status: 'requires_action' } });
        const onFailure = vi.fn();
        renderAction({ paymentMethodSource: 'saved_card', extra: { onFailure } });

        await userEvent.click(screen.getByRole('button', { name: /Pay/i }));

        await screen.findByRole('alert');
        expect(onFailure).toHaveBeenCalledExactlyOnceWith('error');
      });

      it('fires nothing when the Payment Element rejects its own validation', async () => {
        mockSubmit.mockResolvedValue({ error: { message: 'Your card number is incomplete.' } });
        const onFailure = vi.fn();
        renderAction({ extra: { onFailure } });

        await userEvent.click(screen.getByRole('button', { name: /Pay/i }));

        expect(await screen.findByRole('alert')).toHaveTextContent(/incomplete/i);
        expect(onFailure).not.toHaveBeenCalled();
        expect(mockStartPurchaseAction).not.toHaveBeenCalled();
      });

      it('fires nothing on success', async () => {
        const onFailure = vi.fn();
        const { onComplete } = renderAction({ extra: { onFailure } });

        await userEvent.click(screen.getByRole('button', { name: /Pay/i }));

        await waitFor(() => expect(onComplete).toHaveBeenCalled());
        expect(onFailure).not.toHaveBeenCalled();
      });
    });

    describe('errorCopy', () => {
      it('overrides a declined start error, and only for declined', async () => {
        mockStartPurchaseAction.mockResolvedValue({ ok: false, error: 'card_declined' });
        renderAction({
          paymentMethodSource: 'saved_card',
          extra: { errorCopy: { declined: 'Declined. Nothing was charged.' } },
        });

        await userEvent.click(screen.getByRole('button', { name: /Pay/i }));

        expect(await screen.findByRole('alert')).toHaveTextContent(
          'Declined. Nothing was charged.'
        );
      });

      it('overrides the new-card message for declined and auth_failed outcomes', async () => {
        mockConfirmPayment.mockResolvedValue({
          error: {
            type: 'card_error',
            code: 'payment_intent_authentication_failure',
            message: 'Stripe words.',
          },
        });
        renderAction({
          extra: { errorCopy: { declined: 'D copy', auth_failed: 'Auth copy' } },
        });

        await userEvent.click(screen.getByRole('button', { name: /Pay/i }));

        expect(await screen.findByRole('alert')).toHaveTextContent('Auth copy');
      });

      it('overrides the declined copy for a card_declined refusal only', async () => {
        mockConfirmPayment.mockResolvedValue({
          error: { type: 'card_error', code: 'card_declined', message: 'Stripe words.' },
        });
        renderAction({ extra: { errorCopy: { declined: 'D copy' } } });

        await userEvent.click(screen.getByRole('button', { name: /Pay/i }));

        expect(await screen.findByRole('alert')).toHaveTextContent('D copy');
      });

      it('keeps Stripe’s own message for another card error, still reported as declined', async () => {
        mockConfirmPayment.mockResolvedValue({
          error: {
            type: 'card_error',
            code: 'incorrect_cvc',
            message: "Your card's security code is incorrect.",
          },
        });
        const onFailure = vi.fn();
        renderAction({ extra: { errorCopy: { declined: 'D copy' }, onFailure } });

        await userEvent.click(screen.getByRole('button', { name: /Pay/i }));

        expect(await screen.findByRole('alert')).toHaveTextContent(
          "Your card's security code is incorrect."
        );
        expect(onFailure).toHaveBeenCalledWith('declined');
      });

      it('overrides the settlement_outstanding start error', async () => {
        mockStartPurchaseAction.mockResolvedValue({ ok: false, error: 'settlement_outstanding' });
        renderAction({ extra: { errorCopy: { settlement_outstanding: 'Custom outstanding.' } } });

        await userEvent.click(screen.getByRole('button', { name: /Pay/i }));

        expect(await screen.findByRole('alert')).toHaveTextContent('Custom outstanding.');
      });

      it('shows the cause-neutral card-swap copy for card_change_refused', async () => {
        mockStartPurchaseAction.mockResolvedValue({ ok: false, error: 'card_change_refused' });
        renderAction({});

        await userEvent.click(screen.getByRole('button', { name: /Pay/i }));

        const alert = await screen.findByRole('alert');
        expect(alert).toHaveTextContent("We can't swap the card on file");
        expect(alert).not.toHaveTextContent('low-balance setting');
      });

      it('overrides the card_change_refused start error', async () => {
        mockStartPurchaseAction.mockResolvedValue({ ok: false, error: 'card_change_refused' });
        renderAction({ extra: { errorCopy: { card_change_refused: 'Custom swap.' } } });

        await userEvent.click(screen.getByRole('button', { name: /Pay/i }));

        expect(await screen.findByRole('alert')).toHaveTextContent('Custom swap.');
      });

      it('keeps the default copy for an outcome it has no key for', async () => {
        mockStartPurchaseAction.mockResolvedValue({ ok: false, error: 'stripe_error' });
        renderAction({ extra: { errorCopy: { declined: 'D copy' } } });

        await userEvent.click(screen.getByRole('button', { name: /Pay/i }));

        expect(await screen.findByRole('alert')).toHaveTextContent(/couldn't start the payment/i);
      });

      it('exports the generic no-charge copy it falls back to', async () => {
        mockConfirmPayment.mockResolvedValue({
          paymentIntent: { status: 'requires_action', payment_method: 'pm_123' },
        });
        renderAction({});

        await userEvent.click(screen.getByRole('button', { name: /Pay/i }));

        expect(await screen.findByRole('alert')).toHaveTextContent(GENERIC_NO_CHARGE_COPY);
      });
    });
  });
});
