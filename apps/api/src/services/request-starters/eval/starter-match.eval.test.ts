/**
 * BAL-726 — LIVE evaluation of the starter matcher against the labelled set. Skipped unless
 * `STARTER_MATCH_EVAL` is set, because it calls the real model and costs money.
 *
 * ⚠ RUN IT WHENEVER THE PROMPT (`prompts.ts`, `PROMPT_VERSION`) OR THE MODEL
 * (`REQUEST_STARTER_MATCH_MODEL`, `DEFAULT_REQUEST_STARTER_MATCH_MODEL`) CHANGES:
 *
 *   STARTER_MATCH_EVAL=1 ANTHROPIC_API_KEY=… pnpm --filter api exec vitest run \
 *     src/services/request-starters/eval/starter-match.eval.test.ts
 *
 * It asserts 100% on the ticket's acceptance cases and at least 90% overall. A failing run lists
 * the case ids, never the request text.
 */
import { describe, it, expect } from 'vitest';
import { mapWithConcurrency } from '../../../lib/map-with-concurrency.js';
import { createAiClient } from '../../ai/index.js';
import { resolveRequestStarterMatchModel } from '../config.js';
import { interpretStarterMatch } from '../interpret.js';
import {
  requestStarterMatchOutputSchema,
  requestStarterMatchPrompt,
  starterRef,
} from '../prompts.js';
import { requestStarterMatchNoopResult } from '../noop-fallback.js';
import {
  STARTER_MATCH_EVAL_CANDIDATES,
  STARTER_MATCH_EVAL_CASES,
  type EvalCandidate,
  type StarterMatchEvalCase,
} from './starter-match-eval-set.js';

const OVERALL_PASS_RATE = 0.9;
const EVAL_CONCURRENCY = 4;

/** The label a match to `candidate` counts as: a merged starter counts as its target. */
function effectiveLabel(candidate: EvalCandidate): string {
  return candidate.mergedInto ?? candidate.label;
}

async function runCase(
  evalCase: StarterMatchEvalCase,
  ai: ReturnType<typeof createAiClient>
): Promise<boolean> {
  const refs = new Map(STARTER_MATCH_EVAL_CANDIDATES.map((c, i) => [starterRef(i), c.label]));
  const prompt = requestStarterMatchPrompt({
    candidates: STARTER_MATCH_EVAL_CANDIDATES.map((c) => ({
      label: c.label,
      text: c.text,
      labelOnly: c.suggested === true,
    })),
    requestTitle: evalCase.title,
    descriptionText: evalCase.description,
  });
  const result = await ai.generateObject({
    modelId: resolveRequestStarterMatchModel(),
    schema: requestStarterMatchOutputSchema,
    system: prompt.system,
    prompt: prompt.user,
    maxOutputTokens: 512,
    promptId: prompt.promptId,
    promptVersion: prompt.promptVersion,
    noopFallback: requestStarterMatchNoopResult,
  });
  const interpreted = interpretStarterMatch(result.value, refs, null);
  const matchedCandidate =
    interpreted.kind === 'existing'
      ? STARTER_MATCH_EVAL_CANDIDATES.find((c) => c.label === interpreted.starterId)
      : undefined;
  const matchedLabel =
    matchedCandidate === undefined ? undefined : effectiveLabel(matchedCandidate);

  if ('match' in evalCase.expect) return matchedLabel === evalCase.expect.match;
  if ('notMatch' in evalCase.expect) return matchedLabel !== evalCase.expect.notMatch;
  return interpreted.kind === 'new' || interpreted.kind === 'withheld';
}

describe.skipIf(!process.env.STARTER_MATCH_EVAL)('starter matcher — live eval', () => {
  it('passes every acceptance case and 90% overall', { timeout: 600_000 }, async () => {
    const ai = createAiClient({ productionRequirementLabel: 'the starter match eval' });
    const outcomes = await mapWithConcurrency(
      STARTER_MATCH_EVAL_CASES,
      EVAL_CONCURRENCY,
      async (c) => ({ c, passed: await runCase(c, ai) })
    );
    const failedIds = outcomes.filter((o) => !o.passed).map((o) => o.c.id);
    const acceptanceFailed = outcomes.filter((o) => o.c.acceptance && !o.passed).map((o) => o.c.id);

    expect(acceptanceFailed, `acceptance cases failed: ${acceptanceFailed.join(', ')}`).toEqual([]);
    const passRate = 1 - failedIds.length / outcomes.length;
    expect(passRate, `failed cases: ${failedIds.join(', ')}`).toBeGreaterThanOrEqual(
      OVERALL_PASS_RATE
    );
  });
});
