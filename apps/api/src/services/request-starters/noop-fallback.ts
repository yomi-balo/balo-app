import type { RequestStarterMatchOutput } from './prompts.js';

/**
 * DEV/CI ONLY — unreachable in production (`createAiClient` throws when the key is absent).
 * A valid stub so the whole path runs without a key. It is NEVER persisted: the runner skips any
 * result whose `audit.modelId` is `'noop'`, so a placeholder can never become a starter.
 */
export function requestStarterMatchNoopResult(): RequestStarterMatchOutput {
  return {
    suspectedInjection: false,
    decision: 'new',
    starterRef: null,
    newLabel: 'Development placeholder',
    newText: 'No model was called, so this is a placeholder for',
    closestStarterRef: null,
  };
}
