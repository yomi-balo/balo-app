import { describe, it, expect, afterEach, vi } from 'vitest';
import { AiModelNotAllowedError } from '../ai/index.js';
import { PROPOSAL_DRAFT_MODEL_ALLOW_LIST } from '../proposal-draft/config.js';
import {
  DEFAULT_REQUEST_STARTER_MATCH_MODEL,
  REQUEST_STARTER_MATCH_MAX_DESCRIPTION_CHARS,
  REQUEST_STARTER_MATCH_MAX_OUTPUT_TOKENS,
  REQUEST_STARTER_MATCH_MODEL_ALLOW_LIST,
  resolveRequestStarterMatchModel,
} from './config.js';

describe('resolveRequestStarterMatchModel', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('defaults to claude-sonnet-5-5', () => {
    vi.stubEnv('REQUEST_STARTER_MATCH_MODEL', '');
    expect(DEFAULT_REQUEST_STARTER_MATCH_MODEL).toBe('claude-sonnet-5-5');
    expect(resolveRequestStarterMatchModel()).toBe('claude-sonnet-5-5');
  });

  it('allows exactly the models the proposal drafter allows', () => {
    expect([...REQUEST_STARTER_MATCH_MODEL_ALLOW_LIST]).toEqual([
      ...PROPOSAL_DRAFT_MODEL_ALLOW_LIST,
    ]);
  });

  it('accepts an allow-listed override', () => {
    vi.stubEnv('REQUEST_STARTER_MATCH_MODEL', 'claude-sonnet-5');
    expect(resolveRequestStarterMatchModel()).toBe('claude-sonnet-5');
  });

  it('rejects an override outside the allow-list', () => {
    vi.stubEnv('REQUEST_STARTER_MATCH_MODEL', 'gpt-4');
    expect(() => resolveRequestStarterMatchModel()).toThrow(AiModelNotAllowedError);
  });

  it('bounds the output and the description', () => {
    expect(REQUEST_STARTER_MATCH_MAX_OUTPUT_TOKENS).toBe(512);
    expect(REQUEST_STARTER_MATCH_MAX_DESCRIPTION_CHARS).toBe(4000);
  });
});
