/**
 * BAL-710 — the closed vocabulary of prompt-injection signals the AI jobs (brief parse, proposal
 * draft) can raise, and the admin-queue wording for the alert-grade ones.
 *
 * VOCABULARY AND LABELS ONLY. The scan itself lives in `apps/api` (`services/ai/injection-signals`)
 * because the canaries must never reach a client bundle. This file carries no secret, so analytics
 * and the shared types can import it freely.
 *
 * PURE.
 */

export const AI_INJECTION_SIGNALS = [
  'canary',
  'output_phrase_alert',
  'output_phrase_telemetry',
  'hidden_text_tiny',
  'hidden_text_offpage',
  'hidden_text_chars',
] as const;

export type AiInjectionSignal = (typeof AI_INJECTION_SIGNALS)[number];

/** The signals that raise an admin alert. `output_phrase_telemetry` is analytics only. */
export const AI_INJECTION_ALERT_SIGNALS: readonly AiInjectionSignal[] = AI_INJECTION_SIGNALS.filter(
  (signal) => signal !== 'output_phrase_telemetry'
);

export const AI_INJECTION_SIGNAL_LABELS: Readonly<
  Record<Exclude<AiInjectionSignal, 'output_phrase_telemetry'>, string>
> = {
  canary: 'the draft repeated the prompt canary',
  output_phrase_alert: 'the draft used instruction-following wording',
  hidden_text_tiny: 'a PDF holds text under 2pt',
  hidden_text_offpage: 'a PDF holds text outside the page',
  hidden_text_chars: 'a text file or typed text holds invisible characters',
};

/** De-duplicated, in vocabulary order, so the same hits always read and log the same way. */
export function orderAiInjectionSignals(signals: Iterable<AiInjectionSignal>): AiInjectionSignal[] {
  const present = new Set(signals);
  return AI_INJECTION_SIGNALS.filter((signal) => present.has(signal));
}
