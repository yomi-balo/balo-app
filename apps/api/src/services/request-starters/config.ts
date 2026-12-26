import { resolveModelId } from '../ai/index.js';

/**
 * The matcher runs after the response, so latency matters less than judgement: the default is
 * the current Sonnet. `REQUEST_STARTER_MATCH_MODEL` overrides it within the list, which mirrors
 * the proposal-draft list (the same approved models); `claude-sonnet-5` stays listed as the
 * rollback.
 */
export const DEFAULT_REQUEST_STARTER_MATCH_MODEL = 'claude-sonnet-5-5';

export const REQUEST_STARTER_MATCH_MODEL_ALLOW_LIST = [
  'claude-sonnet-5-5',
  'claude-sonnet-5',
  'claude-opus-5',
  'claude-opus-4-8',
] as const;

/** The answer is one decision and at most a label and a sentence. */
export const REQUEST_STARTER_MATCH_MAX_OUTPUT_TOKENS = 512;

/** The request description is cut to this many characters before it reaches the prompt. */
export const REQUEST_STARTER_MATCH_MAX_DESCRIPTION_CHARS = 4000;

export function resolveRequestStarterMatchModel(): string {
  return resolveModelId({
    override: process.env.REQUEST_STARTER_MATCH_MODEL,
    defaultModelId: DEFAULT_REQUEST_STARTER_MATCH_MODEL,
    allowList: REQUEST_STARTER_MATCH_MODEL_ALLOW_LIST,
  });
}
