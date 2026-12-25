import { EMPTY_BRIEF_FACTS_OUTPUT, EMPTY_FOLLOW_UP, type BriefParseOutput } from './prompts.js';

/**
 * ⚠⚠ THE SYNTHETIC MARKER. Exported as constants, and asserted against these exact literals in
 * `noop-fallback.test.ts` (fix round F10), because the whole point of this stub is that a human
 * looking at a dev/CI brief can tell AT A GLANCE that no model read anything. A quiet edit that
 * made this read like a real draft would be indistinguishable from one — the failure this file
 * exists to prevent, and it had zero coverage before F10.
 */
export const PROJECT_BRIEF_NOOP_TITLE = 'Draft brief (development placeholder)';

/** The claim-nothing sentence. It must keep saying the documents were NOT read. */
export const PROJECT_BRIEF_NOOP_DISCLAIMER =
  'Development placeholder — no model was called, so the attached documents were not read.';

/** {@link PROJECT_BRIEF_NOOP_DISCLAIMER} for a source that is typed text with no files. */
export const PROJECT_BRIEF_NOOP_TEXT_DISCLAIMER =
  'Development placeholder — no model was called, so the typed description was not read.';

/**
 * ⚠ DEV/CI ONLY — unreachable in production (`createAiClient` throws when the key is absent).
 * The transcript Noop passes its input through; a brief parse has NO honest passthrough (there
 * is no "the text itself" to hand back for a binary PDF/image), so this returns a VISIBLY
 * SYNTHETIC stub that never claims to have read the documents. Its purpose is exactly the
 * transcript Noop's: let dev + CI exercise the whole path end to end without a key.
 *
 * The parse row will carry `model_id = 'noop'`, which is how an operator tells a stub from a
 * real draft.
 *
 * ⚠ EVERY TAXONOMY ARRAY IS EMPTY, DELIBERATELY. A stub must never put a slug or a label into a
 * draft a human will read as extracted signal.
 */
export function projectBriefNoopResult(fileNames: readonly string[]): BriefParseOutput {
  const textOnly = fileNames.length === 0;
  const disclaimer = textOnly ? PROJECT_BRIEF_NOOP_TEXT_DISCLAIMER : PROJECT_BRIEF_NOOP_DISCLAIMER;
  const fileList = textOnly
    ? '(typed description)'
    : fileNames.map((name) => `- ${name}`).join('\n');
  return {
    outcome: 'drafted',
    suspectedInjection: false,
    followUp: EMPTY_FOLLOW_UP,
    title: PROJECT_BRIEF_NOOP_TITLE,
    descriptionMarkdown: `${disclaimer}\n\n${fileList}`,
    tagSlugs: [],
    productSlugs: [],
    unmatchedTagLabels: [],
    unmatchedProductLabels: [],
    ...EMPTY_BRIEF_FACTS_OUTPUT,
  };
}

/**
 * BAL-589 — the case-source sibling of {@link projectBriefNoopResult}. Same synthetic-marker
 * contract: a dev/CI brief drafted from a case must be just as visibly unreal as one drafted
 * from documents, and must carry the four from-case headings so the dev/CI path exercises the
 * same markdown shape a real draft would.
 */
export function projectBriefCaseNoopResult(caseTitle: string): BriefParseOutput {
  const descriptionMarkdown =
    `${PROJECT_BRIEF_NOOP_DISCLAIMER}\n\n` +
    `## Problem\n${PROJECT_BRIEF_NOOP_DISCLAIMER}\n\n` +
    `## Resolved in the case\n(not read)\n\n` +
    `## What's left\n(not read)\n\n` +
    `## Likely scope\n(not read)`;
  return {
    outcome: 'drafted',
    suspectedInjection: false,
    followUp: EMPTY_FOLLOW_UP,
    title: `${PROJECT_BRIEF_NOOP_TITLE} — ${caseTitle}`,
    descriptionMarkdown,
    tagSlugs: [],
    productSlugs: [],
    unmatchedTagLabels: [],
    unmatchedProductLabels: [],
    ...EMPTY_BRIEF_FACTS_OUTPUT,
  };
}
