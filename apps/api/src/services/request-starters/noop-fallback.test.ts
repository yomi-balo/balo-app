import { describe, it, expect } from 'vitest';
import { interpretStarterMatch } from './interpret.js';
import { requestStarterMatchNoopResult } from './noop-fallback.js';
import { requestStarterMatchOutputSchema } from './prompts.js';

describe('requestStarterMatchNoopResult', () => {
  it('is a valid model output', () => {
    expect(requestStarterMatchOutputSchema.safeParse(requestStarterMatchNoopResult()).success).toBe(
      true
    );
  });

  it('interprets as a usable new starter, so the only guard against persisting it is the noop model id', () => {
    expect(interpretStarterMatch(requestStarterMatchNoopResult(), new Map(), null).kind).toBe(
      'new'
    );
  });
});
