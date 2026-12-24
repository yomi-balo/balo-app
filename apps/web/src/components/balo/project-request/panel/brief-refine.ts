/**
 * BAL-725 — the pure model behind the `refine` step: what the client has confirmed, what is
 * still a guess, which quick questions are left, and what a Regenerate keeps. No React, no
 * storage, no analytics.
 *
 * ⚠ HOLDS NO DATES. The draft is stored as JSON in localStorage, so the model's deadline reading
 * keeps its `YYYY-MM-DD` string and is only turned into text by {@link deadlineTimelineText}.
 */
import {
  MAX_QUICK_QUESTIONS,
  PROJECT_BRIEF_FACT_CHOICES,
  QUICK_QUESTION_FACT_KEYS,
  briefFactChoiceLabel,
  narrowStoredBriefParseFacts,
  isMigrationBrief,
  type ProjectBriefChoiceFactKey,
  type ProjectBriefDeadlineReading,
  type ProjectBriefFactBasis,
  type ProjectBriefFactKey,
  type ProjectBriefFacts,
  type ProjectBriefParseFacts,
  type QuickQuestionFactKey,
} from '@balo/shared/project-requests';
import { projectBriefFactsSchema } from '@/lib/project-request/brief-facts-schema';
import { NO_FIXED_DATE_TEXT } from './constants';

export interface FactOption {
  /** What is handed back on a pick: a choice code, or the deadline's timeline text. */
  value: string;
  label: string;
}

export interface BriefRefineDraft {
  /** Working copy of the facts. `confirmed` is set here only, by the client's own answer. */
  facts: ProjectBriefFacts;
  /** The model's reading of the deadline: the suggested date and the phrase it came from. */
  deadline: ProjectBriefDeadlineReading | null;
  /** Remaining quick questions; the head is the one on screen. */
  questions: QuickQuestionFactKey[];
  /** Never asked again, and kept across a Regenerate. */
  skipped: QuickQuestionFactKey[];
  /** Stated facts the client changed, so the description may still mention the old answer. */
  staleStated: ProjectBriefFactKey[];
  /** Questions queued for this brief so far, across Regenerates; the cap of two is per request. */
  questionsShown: number;
}

export type PreviousBasis = ProjectBriefFactBasis | 'missing';

export interface ConfirmResult {
  next: BriefRefineDraft;
  previousBasis: PreviousBasis;
  sameValue: boolean;
}

export interface BriefFactCounts {
  assumed: number;
  confirmed: number;
  missing: number;
}

const CHOICE_FACT_KEYS: readonly ProjectBriefChoiceFactKey[] = [
  'salesforce_status',
  'user_count',
  'records_to_move',
];

const ALL_FACT_KEYS: readonly ProjectBriefFactKey[] = ['deadline', ...CHOICE_FACT_KEYS];

/** Narrows a fact key to the ones that carry a choice code (everything but the deadline). */
export function isChoiceKey(key: ProjectBriefFactKey): key is ProjectBriefChoiceFactKey {
  return key !== 'deadline';
}

function isQuickQuestionKey(value: unknown): value is QuickQuestionFactKey {
  return QUICK_QUESTION_FACT_KEYS.some((key) => key === value);
}

function isFactKey(value: unknown): value is ProjectBriefFactKey {
  return ALL_FACT_KEYS.some((key) => key === value);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** The basis a fact stands on, or `null` when it has no value. */
export function factBasis(facts: ProjectBriefFacts, key: ProjectBriefFactKey): PreviousBasis {
  if (key === 'deadline') return facts.deadline?.basis ?? 'missing';
  return facts[key]?.basis ?? 'missing';
}

/** The stored code of a choice fact, or `null` when it has none. */
export function factValue(facts: ProjectBriefFacts, key: ProjectBriefChoiceFactKey): string | null {
  return facts[key]?.value ?? null;
}

function isValidChoice(key: ProjectBriefChoiceFactKey, value: string): boolean {
  const choices: readonly { readonly value: string }[] = PROJECT_BRIEF_FACT_CHOICES[key];
  return choices.some((choice) => choice.value === value);
}

function withConfirmedChoice(
  facts: ProjectBriefFacts,
  key: ProjectBriefChoiceFactKey,
  value: string
): ProjectBriefFacts {
  return { ...facts, [key]: { value, basis: 'confirmed' } } as ProjectBriefFacts;
}

function withKey<T>(list: readonly T[], key: T): T[] {
  return list.includes(key) ? [...list] : [...list, key];
}

function removeQuestion(draft: BriefRefineDraft, key: ProjectBriefFactKey): QuickQuestionFactKey[] {
  return draft.questions.filter((entry) => entry !== key);
}

/** A fresh working copy from what the worker returned. */
export function initialBriefRefine(parse: ProjectBriefParseFacts): BriefRefineDraft {
  return {
    facts: parse.facts,
    deadline: parse.deadline,
    questions: [...parse.quickQuestions],
    skipped: [],
    staleStated: [],
    questionsShown: parse.quickQuestions.length,
  };
}

/** The first and only date format the client sees: "1 July 2027". */
export function formatDeadlineDate(isoDate: string): string {
  const [year, month, day] = isoDate.split('-').map(Number);
  if (year === undefined || month === undefined || day === undefined) return isoDate;
  return new Intl.DateTimeFormat('en-AU', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(Date.UTC(year, month - 1, day)));
}

function suggestedDeadlineText(isoDate: string): string {
  return `Before ${formatDeadlineDate(isoDate)}`;
}

/** The timeline text the model's reading stands for, or `null` when it gave nothing to show. */
export function deadlineTimelineText(reading: ProjectBriefDeadlineReading | null): string | null {
  if (reading === null) return null;
  if (reading.date !== null) return suggestedDeadlineText(reading.date);
  if (reading.noFixedDate) return NO_FIXED_DATE_TEXT;
  return reading.quote;
}

/**
 * Fold a fresh draft into the working copy. Every confirmed fact survives; everything else takes
 * the new draft's reading. A skipped question stays skipped, and a confirmed deadline keeps the
 * timeline the client chose.
 */
export function mergeOnGenerate(
  prev: BriefRefineDraft | null,
  parse: ProjectBriefParseFacts,
  timeline: string | null
): { briefRefine: BriefRefineDraft; timeline: string | null } {
  const previous = prev ?? initialBriefRefine({ facts: {}, deadline: null, quickQuestions: [] });
  const keptFacts: ProjectBriefFacts = { ...parse.facts };
  const confirmed = new Set<ProjectBriefFactKey>();
  for (const key of ALL_FACT_KEYS) {
    if (factBasis(previous.facts, key) !== 'confirmed') continue;
    confirmed.add(key);
    Object.assign(keptFacts, { [key]: previous.facts[key] });
  }
  // A confirmed answer that differs from what the new draft reads as stated gets the "may still
  // mention the old answer" note.
  const staleStated: ProjectBriefFactKey[] = CHOICE_FACT_KEYS.filter((key) => {
    const fresh = parse.facts[key];
    return (
      confirmed.has(key) &&
      fresh?.basis === 'stated' &&
      fresh.value !== factValue(previous.facts, key)
    );
  });
  const skipped = previous.skipped;
  const room = Math.max(0, MAX_QUICK_QUESTIONS - previous.questionsShown);
  const questions = parse.quickQuestions
    .filter((key) => !confirmed.has(key) && !skipped.includes(key))
    .slice(0, room);
  return {
    briefRefine: {
      facts: keptFacts,
      deadline: parse.deadline,
      questions,
      skipped: [...skipped],
      staleStated,
      questionsShown: previous.questionsShown + questions.length,
    },
    timeline: confirmed.has('deadline') ? timeline : deadlineTimelineText(parse.deadline),
  };
}

/** Record the client's own answer to a choice fact. An unknown code changes nothing. */
export function confirmFact(
  draft: BriefRefineDraft,
  key: ProjectBriefChoiceFactKey,
  value: string
): ConfirmResult {
  if (!isValidChoice(key, value)) {
    return { next: draft, previousBasis: factBasis(draft.facts, key), sameValue: true };
  }
  const previousBasis = factBasis(draft.facts, key);
  const sameValue = factValue(draft.facts, key) === value;
  const changedStated = previousBasis === 'stated' && !sameValue;
  return {
    next: {
      ...draft,
      facts: withConfirmedChoice(draft.facts, key, value),
      questions: removeQuestion(draft, key),
      staleStated: changedStated ? withKey(draft.staleStated, key) : [...draft.staleStated],
    },
    previousBasis,
    sameValue,
  };
}

/** Record the client's own answer to the deadline; the answer's text is the new `timeline`. */
export function confirmDeadline(
  draft: BriefRefineDraft,
  currentTimeline: string | null,
  text: string
): ConfirmResult & { timeline: string } {
  const timeline = text.trim();
  const previousBasis = factBasis(draft.facts, 'deadline');
  const sameValue = previousBasis !== 'missing' && currentTimeline === timeline;
  const changedStated = previousBasis === 'stated' && !sameValue;
  return {
    next: {
      ...draft,
      facts: { ...draft.facts, deadline: { basis: 'confirmed' } },
      questions: removeQuestion(draft, 'deadline'),
      staleStated: changedStated ? withKey(draft.staleStated, 'deadline') : [...draft.staleStated],
    },
    previousBasis,
    sameValue,
    timeline,
  };
}

/** The question on screen is dropped for good. */
export function skipQuestion(draft: BriefRefineDraft, key: QuickQuestionFactKey): BriefRefineDraft {
  return {
    ...draft,
    questions: draft.questions.filter((entry) => entry !== key),
    skipped: withKey(draft.skipped, key),
  };
}

function isFactMissing(facts: ProjectBriefFacts, key: QuickQuestionFactKey): boolean {
  return factBasis(facts, key) === 'missing';
}

/**
 * The quick question to show: the first queued one whose fact is still missing and, for records,
 * that applies to this brief.
 */
export function currentQuestion(
  draft: BriefRefineDraft,
  recordsVisible: boolean
): QuickQuestionFactKey | null {
  const open = draft.questions.find(
    (key) => isFactMissing(draft.facts, key) && (key !== 'records_to_move' || recordsVisible)
  );
  return open ?? null;
}

/** Records to move applies to a migration brief, or once the fact already has a value. */
export function recordsToMoveVisible(
  tagIds: readonly string[],
  tagSlugById: Readonly<Record<string, string>>,
  facts: ProjectBriefFacts
): boolean {
  const slugs = tagIds.flatMap((id) => {
    const slug = tagSlugById[id];
    return slug === undefined ? [] : [slug];
  });
  return isMigrationBrief(slugs) || facts.records_to_move !== undefined;
}

/** The facts shown on the brief, in display order. */
export function visibleFactKeys(recordsVisible: boolean): ProjectBriefFactKey[] {
  return recordsVisible ? [...ALL_FACT_KEYS] : ALL_FACT_KEYS.filter((k) => k !== 'records_to_move');
}

/** How the visible facts stand: guessed, confirmed or not given. Stated facts count as neither. */
export function briefFactCounts(
  draft: BriefRefineDraft,
  timeline: string | null,
  recordsVisible: boolean
): BriefFactCounts {
  const counts: BriefFactCounts = { assumed: 0, confirmed: 0, missing: 0 };
  for (const key of visibleFactKeys(recordsVisible)) {
    const basis = key === 'deadline' && timeline === null ? 'missing' : factBasis(draft.facts, key);
    if (basis === 'assumed') counts.assumed += 1;
    else if (basis === 'confirmed') counts.confirmed += 1;
    else if (basis === 'missing') counts.missing += 1;
  }
  return counts;
}

/** The facts as the submit action takes them. */
export type SubmittedBriefFacts = ReturnType<typeof projectBriefFactsSchema.parse>;

/**
 * What the submit action receives: the facts with a value, read through the action's own schema.
 * `null` when there are none (or, which the panel never produces, when one is outside it).
 */
export function submittedBriefFacts(
  draft: BriefRefineDraft,
  timeline: string | null
): SubmittedBriefFacts | null {
  const entries = Object.entries(draft.facts).filter(
    ([key]) => key !== 'deadline' || timeline !== null
  );
  if (entries.length === 0) return null;
  const parsed = projectBriefFactsSchema.safeParse(Object.fromEntries(entries));
  return parsed.success ? parsed.data : null;
}

function storedCount(raw: unknown, fallback: number): number {
  return typeof raw === 'number' && Number.isInteger(raw) && raw >= 0 ? raw : fallback;
}

/** Tolerant read of a stored `briefRefine`; anything malformed reads as no refine state. */
export function readBriefRefine(value: unknown): BriefRefineDraft | null {
  if (!isRecord(value)) return null;
  const parse = narrowStoredBriefParseFacts({
    facts: value.facts,
    deadline: value.deadline,
    quickQuestions: [],
  });
  const keys = <T>(raw: unknown, guard: (entry: unknown) => entry is T): T[] =>
    Array.isArray(raw) ? raw.filter(guard) : [];
  const skipped = keys(value.skipped, isQuickQuestionKey);
  const questions = narrowStoredBriefParseFacts({
    facts: parse.facts,
    deadline: null,
    quickQuestions: value.questions,
  }).quickQuestions.filter((key) => !skipped.includes(key));
  return {
    facts: parse.facts,
    deadline: parse.deadline,
    questions,
    skipped,
    staleStated: keys(value.staleStated, isFactKey),
    questionsShown: storedCount(value.questionsShown, skipped.length),
  };
}

/**
 * The answers offered for a fact. The deadline's are its timeline texts: the date the draft
 * suggested, when it had one, and "No fixed date".
 */
export function factOptions(
  key: ProjectBriefFactKey,
  reading: ProjectBriefDeadlineReading | null
): FactOption[] {
  if (key !== 'deadline') {
    return PROJECT_BRIEF_FACT_CHOICES[key].map((choice) => ({
      value: choice.value,
      label: choice.label,
    }));
  }
  const date = reading?.date ?? null;
  const suggested = date === null ? null : suggestedDeadlineText(date);
  const options: FactOption[] = [];
  if (suggested !== null) options.push({ value: suggested, label: suggested });
  options.push({ value: NO_FIXED_DATE_TEXT, label: NO_FIXED_DATE_TEXT });
  return options;
}

/** What a fact reads as on the brief, or `null` when it has no value. */
export function factValueLabel(
  draft: BriefRefineDraft,
  key: ProjectBriefFactKey,
  timeline: string | null
): string | null {
  if (key === 'deadline') return timeline;
  const value = factValue(draft.facts, key);
  return value === null ? null : (briefFactChoiceLabel(key, value) ?? null);
}
