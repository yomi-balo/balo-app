import { describe, it, expect } from 'vitest';
import {
  AI_INJECTION_ALERT_SIGNALS,
  AI_INJECTION_SIGNALS,
  AI_INJECTION_SIGNAL_LABELS,
  orderAiInjectionSignals,
} from './ai-injection-signals';

describe('AI injection signal vocabulary', () => {
  it('alert signals are every signal except the telemetry one', () => {
    expect(AI_INJECTION_ALERT_SIGNALS).toEqual([
      'canary',
      'output_phrase_alert',
      'hidden_text_tiny',
      'hidden_text_offpage',
      'hidden_text_chars',
    ]);
    expect(AI_INJECTION_ALERT_SIGNALS).not.toContain('output_phrase_telemetry');
  });

  it('every alert signal has a label', () => {
    for (const signal of AI_INJECTION_ALERT_SIGNALS) {
      expect(AI_INJECTION_SIGNAL_LABELS).toHaveProperty(signal);
    }
  });

  it('orders by vocabulary and drops duplicates', () => {
    expect(
      orderAiInjectionSignals(['hidden_text_tiny', 'canary', 'hidden_text_tiny', 'canary'])
    ).toEqual(['canary', 'hidden_text_tiny']);
    expect(orderAiInjectionSignals([])).toEqual([]);
    expect(orderAiInjectionSignals(new Set(AI_INJECTION_SIGNALS))).toEqual([
      ...AI_INJECTION_SIGNALS,
    ]);
  });
});
