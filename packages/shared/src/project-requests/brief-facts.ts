/**
 * project-requests/brief-facts (BAL-725) — the four facts a client can check on an AI-drafted
 * brief before sending it: Deadline, Salesforce today, People using it, Records to move.
 *
 * One vocabulary, read by the worker (narrows what the model said), the web poll (narrows what
 * the row holds), the panel (labels and choices) and the submit action (strict schema).
 * `@balo/db` imports the types TYPE-ONLY.
 *
 * ⚠ THE MODEL'S OUTPUT SCHEMA IS LOOSE AND THIS NARROWING IS STRICT. A fact that breaks a rule
 * here is dropped, never an `invalid_output` retry. The model may state any fact and may ASSUME
 * only the deadline; `confirmed` is set only by the panel when the client answers.
 *
 * ⚠ "ALREADY IN USE" FOR SALESFORCE IS APPLIED AT READ ({@link narrowStoredBriefParseFacts}),
 * NEVER BY THE MODEL: the stored parse result holds only what the model said.
 *
 * ⚠ HOLDS NO DATES, AND MUST NOT ACQUIRE ONE (memory `reference_jsonb_date_type_lie`): the
 * deadline is an ISO `YYYY-MM-DD` string.
 *
 * ⚠ NO `.js` EXTENSIONS ON RELATIVE IMPORTS IN `packages/shared`. EVER.
 *
 * PURE. No I/O, no clock (the caller passes `today`), no `server-only`.
 */
import { z } from 'zod';

// ── Vocabulary ─────────────────────────────────────────────────────────────────────────

export const PROJECT_BRIEF_FACT_KEYS = [
  'deadline',
  'salesforce_status',
  'user_count',
  'records_to_move',
] as const;

export type ProjectBriefFactKey = (typeof PROJECT_BRIEF_FACT_KEYS)[number];
export type ProjectBriefChoiceFactKey = Exclude<ProjectBriefFactKey, 'deadline'>;

export const PROJECT_BRIEF_FACT_CHOICES = {
  salesforce_status: [
    { value: 'in_use', label: 'Already in use' },
    { value: 'bought_not_set_up', label: 'Bought, not set up' },
    { value: 'not_yet', label: 'Not yet' },
  ],
  user_count: [
    { value: 'under_10', label: 'Under 10' },
    { value: '10_to_50', label: '10 to 50' },
    { value: '51_to_200', label: '51 to 200' },
    { value: 'over_200', label: 'Over 200' },
  ],
  records_to_move: [
    { value: 'under_10k', label: 'Under 10,000' },
    { value: '10k_to_50k', label: '10,000 to 50,000' },
    { value: 'over_50k', label: 'Over 50,000' },
  ],
} as const satisfies Record<
  ProjectBriefChoiceFactKey,
  readonly { readonly value: string; readonly label: string }[]
>;

export const PROJECT_BRIEF_FACT_LABELS: Record<ProjectBriefFactKey, string> = {
  deadline: 'Deadline',
  salesforce_status: 'Salesforce today',
  user_count: 'People using it',
  records_to_move: 'Records to move',
};

export type ProjectBriefFactBasis = 'stated' | 'assumed' | 'confirmed';

const FACT_BASES: readonly ProjectBriefFactBasis[] = ['stated', 'assumed', 'confirmed'];

type ChoiceValue<K extends ProjectBriefChoiceFactKey> =
  (typeof PROJECT_BRIEF_FACT_CHOICES)[K][number]['value'];

/**
 * The facts a brief carries. The deadline holds its basis only: its text lives in `timeline`.
 * ⚠ HOLDS NO DATES.
 */
export type ProjectBriefFacts = {
  readonly deadline?: { readonly basis: ProjectBriefFactBasis };
} & {
  readonly [K in ProjectBriefChoiceFactKey]?: {
    readonly value: ChoiceValue<K>;
    readonly basis: ProjectBriefFactBasis;
  };
};

// ── Quick questions ────────────────────────────────────────────────────────────────────

export const QUICK_QUESTION_FACT_KEYS = ['deadline', 'user_count', 'records_to_move'] as const;
export type QuickQuestionFactKey = (typeof QUICK_QUESTION_FACT_KEYS)[number];
export const MAX_QUICK_QUESTIONS = 2;

// ── The parse-time shape ───────────────────────────────────────────────────────────────

/** The deadline as the model read it. `date` is ISO `YYYY-MM-DD`. */
export interface ProjectBriefDeadlineReading {
  readonly date: string | null;
  readonly noFixedDate: boolean;
  readonly quote: string | null;
  readonly basis: 'stated' | 'assumed';
}

/** What `project_brief_parses.result.briefFacts` holds and the poll hands the panel. */
export interface ProjectBriefParseFacts {
  readonly facts: ProjectBriefFacts;
  readonly deadline: ProjectBriefDeadlineReading | null;
  readonly quickQuestions: readonly QuickQuestionFactKey[];
}

// ── Caps ───────────────────────────────────────────────────────────────────────────────

const MIN_QUOTE_LENGTH = 3;
const MAX_QUOTE_LENGTH = 80;
const MAX_DEADLINE_YEARS_AHEAD = 5;
const NO_FIXED_DATE = 'no_fixed_date';
const DEFAULT_SALESFORCE_STATUS = 'in_use';

// ── Helpers ────────────────────────────────────────────────────────────────────────────

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isFactBasis(value: unknown): value is ProjectBriefFactBasis {
  return FACT_BASES.some((basis) => basis === value);
}

function isFactKey(value: unknown): value is ProjectBriefFactKey {
  return PROJECT_BRIEF_FACT_KEYS.some((key) => key === value);
}

function isQuickQuestionKey(value: unknown): value is QuickQuestionFactKey {
  return QUICK_QUESTION_FACT_KEYS.some((key) => key === value);
}

function isChoiceFactKey(key: ProjectBriefFactKey): key is ProjectBriefChoiceFactKey {
  return key !== 'deadline';
}

function choiceValueOf(key: ProjectBriefChoiceFactKey, value: unknown): string | null {
  const choices: readonly { readonly value: string }[] = PROJECT_BRIEF_FACT_CHOICES[key];
  return choices.find((choice) => choice.value === value)?.value ?? null;
}

/** The display label of a stored choice code, or null for a code outside the vocabulary. */
export function briefFactChoiceLabel(key: ProjectBriefChoiceFactKey, value: string): string | null {
  const choices: readonly { readonly value: string; readonly label: string }[] =
    PROJECT_BRIEF_FACT_CHOICES[key];
  return choices.find((choice) => choice.value === value)?.label ?? null;
}

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** True for a real calendar date written `YYYY-MM-DD`. */
function isRealIsoDate(value: string): boolean {
  const match = ISO_DATE.exec(value);
  if (match === null) return false;
  const [, year, month, day] = match;
  if (year === undefined || month === undefined || day === undefined) return false;
  const parsed = new Date(Date.UTC(Number(year), Number(month) - 1, Number(day)));
  return parsed.toISOString().slice(0, 10) === value;
}

function addYears(isoDate: string, years: number): string {
  const year = String(Number(isoDate.slice(0, 4)) + years).padStart(4, '0');
  return `${year}${isoDate.slice(4)}`;
}

function collapseWhitespace(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

/** The quote when it is 3-80 characters and occurs verbatim in one of the typed texts. */
function verbatimQuote(raw: unknown, typedTexts: readonly (string | null)[]): string | null {
  if (typeof raw !== 'string') return null;
  const quote = collapseWhitespace(raw);
  if (quote.length < MIN_QUOTE_LENGTH || quote.length > MAX_QUOTE_LENGTH) return null;
  const found = typedTexts.some(
    (text) => text !== null && collapseWhitespace(text).includes(quote)
  );
  return found ? quote : null;
}

function readDeadline(
  entry: Record<string, unknown>,
  ctx: { typedTexts: readonly (string | null)[]; today: string }
): ProjectBriefDeadlineReading | null {
  const { basis, value } = entry;
  if (basis !== 'stated' && basis !== 'assumed') return null;
  if (typeof value !== 'string') return null;
  const quote = verbatimQuote(entry.quote, ctx.typedTexts);
  if (value === NO_FIXED_DATE) {
    return basis === 'stated' ? { date: null, noFixedDate: true, quote, basis } : null;
  }
  if (value === '') {
    return basis === 'stated' && quote !== null
      ? { date: null, noFixedDate: false, quote, basis }
      : null;
  }
  if (!isRealIsoDate(value)) return null;
  if (value < ctx.today || value > addYears(ctx.today, MAX_DEADLINE_YEARS_AHEAD)) return null;
  return { date: value, noFixedDate: false, quote, basis };
}

function dropCoveredQuestions(
  keys: readonly unknown[],
  facts: ProjectBriefFacts
): QuickQuestionFactKey[] {
  const questions: QuickQuestionFactKey[] = [];
  for (const key of keys) {
    if (!isQuickQuestionKey(key) || questions.includes(key) || facts[key] !== undefined) continue;
    questions.push(key);
    if (questions.length === MAX_QUICK_QUESTIONS) break;
  }
  return questions;
}

// ── Narrowing what the model said ──────────────────────────────────────────────────────

/**
 * THE narrowing for the model's `facts` and `quickQuestions`, used by the worker before it
 * writes `result.briefFacts`. Never throws: an unknown key or value, an `assumed` basis on
 * anything but the deadline, an unreal, past or too-distant date, and a duplicate are dropped.
 * A quote that is not a verbatim 3-80 character substring of one of `typedTexts`
 * (whitespace-collapsed, case-sensitive) is dropped and the date kept. A question is dropped
 * when its fact is already present, and at most {@link MAX_QUICK_QUESTIONS} remain.
 */
export function narrowModelBriefFacts(
  raw: { readonly facts: readonly unknown[]; readonly quickQuestions: readonly unknown[] },
  ctx: { readonly typedTexts: readonly (string | null)[]; readonly today: string }
): ProjectBriefParseFacts {
  const facts: {
    -readonly [K in keyof ProjectBriefFacts]: ProjectBriefFacts[K];
  } = {};
  const seen = new Set<ProjectBriefFactKey>();
  let deadline: ProjectBriefDeadlineReading | null = null;
  for (const entry of raw.facts) {
    if (!isRecord(entry) || !isFactKey(entry.key) || seen.has(entry.key)) continue;
    const { key } = entry;
    if (!isChoiceFactKey(key)) {
      const reading = readDeadline(entry, ctx);
      if (reading === null) continue;
      seen.add(key);
      deadline = reading;
      facts.deadline = { basis: reading.basis };
      continue;
    }
    const value = choiceValueOf(key, entry.value);
    if (value === null || entry.basis !== 'stated') continue;
    seen.add(key);
    Object.assign(facts, { [key]: { value, basis: 'stated' } });
  }
  return {
    facts,
    deadline,
    quickQuestions: dropCoveredQuestions(raw.quickQuestions, facts),
  };
}

// ── Narrowing what a row holds ─────────────────────────────────────────────────────────

/**
 * Tolerant read of a stored `brief_facts` value: keeps every well-formed entry, drops the rest,
 * adds no defaults. Used by the project detail page and the submit action's stored copy.
 */
export function narrowStoredBriefFacts(value: unknown): ProjectBriefFacts {
  if (!isRecord(value)) return {};
  const facts: { -readonly [K in keyof ProjectBriefFacts]: ProjectBriefFacts[K] } = {};
  const { deadline } = value;
  if (isRecord(deadline) && isFactBasis(deadline.basis)) {
    facts.deadline = { basis: deadline.basis };
  }
  for (const key of PROJECT_BRIEF_FACT_KEYS) {
    if (!isChoiceFactKey(key)) continue;
    const entry = value[key];
    if (!isRecord(entry) || !isFactBasis(entry.basis)) continue;
    const choice = choiceValueOf(key, entry.value);
    if (choice !== null) Object.assign(facts, { [key]: { value: choice, basis: entry.basis } });
  }
  return facts;
}

function narrowStoredDeadline(value: unknown): ProjectBriefDeadlineReading | null {
  if (!isRecord(value)) return null;
  const { date, noFixedDate, quote, basis } = value;
  if (basis !== 'stated' && basis !== 'assumed') return null;
  if (typeof noFixedDate !== 'boolean') return null;
  if (date !== null && (typeof date !== 'string' || !isRealIsoDate(date))) return null;
  if (quote !== null && typeof quote !== 'string') return null;
  return { date, noFixedDate, quote, basis };
}

/** Salesforce is assumed to be in use unless the brief says otherwise. Applied at read only. */
function withBriefFactDefaults(facts: ProjectBriefFacts): ProjectBriefFacts {
  if (facts.salesforce_status !== undefined) return facts;
  return {
    ...facts,
    salesforce_status: { value: DEFAULT_SALESFORCE_STATUS, basis: 'assumed' },
  };
}

/**
 * Tolerant read of `project_brief_parses.result.briefFacts`, used by the poll. A row saved
 * before v8 has none, and reads as the defaults: Salesforce "Already in use" (assumed), no
 * deadline, no questions.
 */
export function narrowStoredBriefParseFacts(value: unknown): ProjectBriefParseFacts {
  const record = isRecord(value) ? value : {};
  const deadline = narrowStoredDeadline(record.deadline);
  const stored = narrowStoredBriefFacts(record.facts);
  const base: ProjectBriefFacts =
    deadline !== null && stored.deadline === undefined
      ? { ...stored, deadline: { basis: deadline.basis } }
      : stored;
  const facts = withBriefFactDefaults(base);
  const rawQuestions: readonly unknown[] = Array.isArray(record.quickQuestions)
    ? record.quickQuestions
    : [];
  return { facts, deadline, quickQuestions: dropCoveredQuestions(rawQuestions, facts) };
}

// ── The submit boundary ────────────────────────────────────────────────────────────────

function choiceValues<K extends ProjectBriefChoiceFactKey>(key: K): z.ZodLiteral<ChoiceValue<K>> {
  return z.literal(PROJECT_BRIEF_FACT_CHOICES[key].map((choice) => choice.value));
}

/**
 * The strict schema the submit action parses `briefFacts` with. Refuses an unknown key, an
 * unknown value, and an `assumed` basis on user_count or records_to_move (only the deadline
 * and Salesforce status may be assumed).
 */
export const projectBriefFactsSchema = z.strictObject({
  deadline: z.strictObject({ basis: z.enum(['stated', 'assumed', 'confirmed']) }).optional(),
  salesforce_status: z
    .strictObject({
      value: choiceValues('salesforce_status'),
      basis: z.enum(['stated', 'assumed', 'confirmed']),
    })
    .optional(),
  user_count: z
    .strictObject({
      value: choiceValues('user_count'),
      basis: z.enum(['stated', 'confirmed']),
    })
    .optional(),
  records_to_move: z
    .strictObject({
      value: choiceValues('records_to_move'),
      basis: z.enum(['stated', 'confirmed']),
    })
    .optional(),
});

// ── Records to move ────────────────────────────────────────────────────────────────────

/** Tag slugs of the migration work, for which "Records to move" is shown. */
export const MIGRATION_PROJECT_TAG_SLUGS = [
  'data-migration-data-cleanup',
  'org-merge-consolidation',
] as const;

export function isMigrationBrief(tagSlugs: readonly string[]): boolean {
  return tagSlugs.some((slug) =>
    MIGRATION_PROJECT_TAG_SLUGS.some((migrationSlug) => migrationSlug === slug)
  );
}
