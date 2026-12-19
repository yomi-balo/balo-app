import type { ProposalDraftModelOutput } from './prompts.js';

/**
 * The synthetic markers. Exported as constants and asserted against these exact literals in
 * `noop-fallback.test.ts`, because the point of this stub is that a person looking at a dev/CI
 * draft can tell at a glance that no model read the request.
 */
export const PROPOSAL_DRAFT_NOOP_DISCLAIMER =
  'Development placeholder — no model was called, so this draft was not written from the request.';

export const PROPOSAL_DRAFT_NOOP_MILESTONE_TITLES = [
  'Placeholder milestone one',
  'Placeholder milestone two',
] as const;

/**
 * Written as the condition alone: the composer already labels the field "Done when", the same
 * rule the system prompt gives the model.
 */
export const PROPOSAL_DRAFT_NOOP_ACCEPTANCE_CRITERIA =
  'This placeholder is replaced with real content.';

/**
 * DEV/CI ONLY — unreachable in production (`createAiClient` throws when the key is absent).
 * Lets dev and CI exercise the whole path end to end without a key. The row carries
 * `model_id = 'noop'`, which is how an operator tells a stub from a real draft.
 */
export function proposalDraftNoopResult(): ProposalDraftModelOutput {
  return {
    suspectedInjection: false,
    overviewHtml: `<p>${PROPOSAL_DRAFT_NOOP_DISCLAIMER}</p>`,
    milestones: PROPOSAL_DRAFT_NOOP_MILESTONE_TITLES.map((title) => ({
      title,
      descriptionHtml: `<p>${PROPOSAL_DRAFT_NOOP_DISCLAIMER}</p>`,
      acceptanceCriteria: PROPOSAL_DRAFT_NOOP_ACCEPTANCE_CRITERIA,
    })),
  };
}
