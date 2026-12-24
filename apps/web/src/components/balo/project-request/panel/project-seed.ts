/**
 * BAL-582 (§3b/§3c) — pure helpers for seeding a `ProjectRequestPanel` mount from what a visitor
 * typed in the marketing home hero. No React, no storage, no analytics — trivially unit-testable
 * and safe to import from a pure module.
 *
 * The seed RULE itself lives in the HERO (`lib/marketing/project-intent.ts`'s
 * `seedFromHeroQuery`), not here — this module only APPLIES an already-decided seed to a draft.
 */

import type { ProjectStep } from '@/lib/analytics';
import { isDescriptionEmpty } from '@/components/balo/rich-text/plain-text';
import type { ProjectDraft } from './use-project-draft';

/** What the hero hands the panel. Every field is optional — an empty query seeds nothing. */
export interface ProjectRequestSeed {
  /** The hero query, seeded into the `describe` step's text box. */
  describeText?: string;
  productIds?: string[];
}

/**
 * Escape for TEXT CONTENT: `&`, `<`, `>` — same alphabet and order as
 * `markdown-to-project-html.ts`'s `escapeText`, so a seeded description is escaped exactly the
 * way the AI-brief HTML pipeline escapes text. Not imported from there: that module's escaper is
 * a private, unexported helper of a converter with a much larger contract than this one field.
 */
function escapeText(text: string): string {
  return text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}

/** A seed with no text and no product ids is no seed at all. */
export function isSeedEmpty(seed: ProjectRequestSeed | undefined): boolean {
  if (seed === undefined) return true;
  const hasText = seed.describeText !== undefined && seed.describeText.length > 0;
  const hasProducts = seed.productIds !== undefined && seed.productIds.length > 0;
  return !hasText && !hasProducts;
}

/** Who the panel is for: a client's own request, a staff raise, or a case conversion. */
export type PanelMode = 'client' | 'raise' | 'case';

/** A case mount wins over raise: it is bound to a case, whoever opened it. */
export function panelModeFor(isCaseMount: boolean, isRaise: boolean): PanelMode {
  if (isCaseMount) return 'case';
  return isRaise ? 'raise' : 'client';
}

/**
 * The first step of a mode's stepper, and where `manual`'s Back returns to. A case stepper
 * (`PROJECT_STEPS_CASE`) starts at `manual`.
 */
export function entryStepFor(mode: PanelMode): ProjectStep {
  if (mode === 'case') return 'manual';
  return mode === 'raise' ? 'start' : 'describe';
}

/** The parts of a draft that decide where a resumed mount reopens. */
type ResumableDraft = Pick<ProjectDraft, 'source' | 'title' | 'descriptionHtml' | 'briefRefine'>;

/**
 * Staff raise keeps `start`/`upload`: a resumed `'ai'` draft reopens at `upload`, any other resume
 * or a non-empty seed at `manual`.
 */
function raiseStepFor(
  seed: ProjectRequestSeed | undefined,
  resumeDraft: boolean,
  draft: ResumableDraft
): ProjectStep {
  if (resumeDraft) return draft.source === 'ai' ? 'upload' : 'manual';
  return isSeedEmpty(seed) ? 'start' : 'manual';
}

/**
 * A client mount reopens at `manual` to resume a form they were filling in by hand, and at
 * `refine` to resume an AI draft they had begun checking (a hero search starts a new request at
 * `describe` instead). Everything else — a fresh open, a hero seed — opens at `describe`.
 */
function clientStepFor(
  seed: ProjectRequestSeed | undefined,
  resumeDraft: boolean,
  draft: ResumableDraft
): ProjectStep {
  const hasFormText = draft.title.trim() !== '' || !isDescriptionEmpty(draft.descriptionHtml);
  if (isSeedEmpty(seed) && draft.source === 'ai' && draft.briefRefine !== null && hasFormText) {
    return 'refine';
  }
  return resumeDraft && draft.source === 'manual' && hasFormText ? 'manual' : 'describe';
}

/** The step a mount should OPEN on. A case mount always opens at `manual`, its only form step. */
export function initialStepFor({
  seed,
  resumeDraft,
  draft,
  mode,
}: Readonly<{
  seed: ProjectRequestSeed | undefined;
  resumeDraft: boolean;
  draft: ResumableDraft;
  mode: PanelMode;
}>): ProjectStep {
  if (mode === 'case') return 'manual';
  if (mode === 'raise') return raiseStepFor(seed, resumeDraft, draft);
  return clientStepFor(seed, resumeDraft, draft);
}

/**
 * Typed text → the escaped HTML the rich-text editor and `validateDescription` both accept: a blank
 * line starts a new `<p>`, a single newline is a `<br>`.
 */
export function descriptionTextToHtml(text: string): string {
  const paragraphs: string[][] = [[]];
  for (const line of text.split('\n')) {
    if (line.trim() === '') paragraphs.push([]);
    else paragraphs.at(-1)?.push(escapeText(line.trimEnd()));
  }
  return paragraphs
    .filter((lines) => lines.length > 0)
    .map((lines) => `<p>${lines.join('<br>')}</p>`)
    .join('');
}

/** The search text a seed carries, else `null`. */
export function seedSearchText(seed: ProjectRequestSeed): string | null {
  return seed.describeText ?? null;
}

/** Same ids, in any order. */
function sameIds(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false;
  const set = new Set(a);
  return b.every((id) => set.has(id));
}

/**
 * Is this seed a NEW search — one that starts a fresh request instead of continuing the draft?
 * What the visitor typed in the hero search bar takes precedence over the autosaved draft, so a
 * description saved on an earlier visit can never pin every later search to it.
 *
 * Only a seed carrying search text can be new (an empty search bar with product chips continues
 * the draft). It continues the draft — is NOT new — when:
 * - the draft was started from this very search (`seededFrom.text`, persisted), whatever has been
 *   edited in the panel since, on this visit or an earlier one; or
 * - the draft already holds exactly this text (a draft no search started, typed the same).
 */
export function isNewSearch(
  draft: Pick<ProjectDraft, 'describeText' | 'seededFrom'>,
  seed: ProjectRequestSeed
): boolean {
  const text = seedSearchText(seed);
  if (text === null) return false;
  if (draft.seededFrom?.text === text) return false;
  return text !== draft.describeText.trim();
}

/** A new search's fresh draft: the seed's text, and a record of the search that started it. */
export function freshDraftFields(
  seed: ProjectRequestSeed
): Pick<ProjectDraft, 'describeText' | 'seededFrom'> {
  return {
    describeText: seed.describeText ?? '',
    seededFrom: { text: seedSearchText(seed), productIds: [...(seed.productIds ?? [])] },
  };
}

/** Did the hero's product chips change since the search that seeded this draft? */
export function seedProductsChanged(
  draft: Pick<ProjectDraft, 'seededFrom'>,
  seed: ProjectRequestSeed
): boolean {
  return !sameIds(seed.productIds ?? [], draft.seededFrom?.productIds ?? []);
}

/**
 * Does the draft hold anything the visitor added THEMSELVES — beyond the text and product chips
 * the search seeded (`seededFrom`)? That is what a new search would set aside, so it decides
 * whether Undo is worth offering, and the offer lapses as soon as the fresh draft gains any.
 * Routing and `source` never count: they are defaults or bookkeeping.
 */
export function hasOwnContent(draft: ProjectDraft): boolean {
  const seededText = draft.seededFrom?.text ?? null;
  const seededIds = new Set(draft.seededFrom?.productIds ?? []);
  const describeText = draft.describeText.trim();
  const ownDescribeText = describeText !== '' && describeText !== seededText;
  return (
    ownDescribeText ||
    draft.title.trim() !== '' ||
    !isDescriptionEmpty(draft.descriptionHtml) ||
    draft.productIds.some((id) => !seededIds.has(id)) ||
    draft.tagIds.length > 0 ||
    draft.documents.length > 0 ||
    draft.budgetMinCents !== null ||
    draft.budgetMaxCents !== null ||
    draft.timeline !== null
  );
}

/**
 * The patch to apply to the draft's text when the seed CONTINUES the draft (not `isNewSearch`). It
 * only fills a blank box, so an edit made in the panel always survives a reopen. A seed with no
 * text, or a draft that already holds some, gives an empty patch — never an explicit `undefined`.
 */
export function seedTextPatch(
  draft: Pick<ProjectDraft, 'describeText'>,
  seed: ProjectRequestSeed
): Partial<Pick<ProjectDraft, 'describeText'>> {
  if (seed.describeText === undefined || draft.describeText.trim() !== '') return {};
  return { describeText: seed.describeText };
}

/**
 * Union the seeded product ids into the draft's own — filtered to ids that actually exist in the
 * loaded products taxonomy (`liveIds`), so a stale id from an earlier taxonomy shape never lands
 * in the draft. The draft's OWN ids are never touched or reordered; only genuinely new, live
 * seeded ids are appended. Returns `null` (no write) when there is nothing new to add — including
 * when every seeded id is already in the draft, or none is live.
 */
export function mergeSeedProductIds(
  draftIds: readonly string[],
  seedIds: readonly string[],
  liveIds: ReadonlySet<string>
): string[] | null {
  const draftIdSet = new Set(draftIds);
  const newIds: string[] = [];
  for (const id of seedIds) {
    if (liveIds.has(id) && !draftIdSet.has(id) && !newIds.includes(id)) {
      newIds.push(id);
    }
  }
  if (newIds.length === 0) return null;
  return [...draftIds, ...newIds];
}
