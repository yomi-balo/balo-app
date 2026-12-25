/**
 * project-requests/brief-follow-up (BAL-724) — the ONE follow-up question a first brief draft may
 * ask when the client's input names a project but is too thin to scope.
 *
 * The worker stores the question on the `needs_detail` row (`project_brief_parses.follow_up`),
 * the poll action hands it to the panel, and the answer starts a second draft whose prompt
 * repeats it. All three read the same caps and the same narrowing, so they live here: `@balo/db`
 * imports the type TYPE-ONLY, `apps/api` and `apps/web` import the values.
 *
 * ⚠ THE MODEL'S OUTPUT SCHEMA IS DELIBERATELY LOOSE ON THE FOLLOW-UP, AND THIS NARROWING IS
 * STRICT. A question that breaks a bound here is not an `invalid_output` retry: the worker
 * stores `follow_up = NULL` and the panel asks
 * {@link PROJECT_BRIEF_FALLBACK_FOLLOW_UP_QUESTION} instead. The poll applies the same narrowing
 * on read, because a row written by an older deploy, or repaired by hand, is still `jsonb`.
 *
 * ⚠ NO `.js` EXTENSIONS ON RELATIVE IMPORTS IN `packages/shared`. EVER
 * (memory `reference_balo_shared_no_js_extensions_in_reexports`).
 *
 * PURE. No I/O, no clock, no `server-only`.
 */

// ── Topics ─────────────────────────────────────────────────────────────────────────────

/**
 * The fixed list a follow-up question may be about. The model picks ONE and returns its `key`;
 * `promptLabel` is what the prompt shows it. Budget is deliberately absent: Balo does not ask a
 * client for one before an expert has scoped the work.
 */
export const PROJECT_BRIEF_FOLLOW_UP_TOPICS = [
  { key: 'current_tools', promptLabel: 'what they use today: tools, spreadsheets or another CRM' },
  { key: 'salesforce_status', promptLabel: 'whether they already have Salesforce' },
  { key: 'teams_and_headcount', promptLabel: 'which teams will use it and how many people' },
  { key: 'data_volume', promptLabel: 'how much data there is to move or connect' },
  { key: 'deadline', promptLabel: 'when they need it done' },
] as const;

export type ProjectBriefFollowUpTopic = (typeof PROJECT_BRIEF_FOLLOW_UP_TOPICS)[number]['key'];

// ── Caps ───────────────────────────────────────────────────────────────────────────────

/** The question, as the client reads it. */
export const MAX_FOLLOW_UP_QUESTION_LENGTH = 120;
/** One option, as a button label. */
export const MAX_FOLLOW_UP_OPTION_LENGTH = 40;
/** Fewest model options a question may carry; the app adds "Something else" on top. */
export const MIN_FOLLOW_UP_OPTIONS = 2;
/** Most model options a question may carry; the app adds "Something else" on top. */
export const MAX_FOLLOW_UP_OPTIONS = 4;
/** The free-text box under the options. */
export const MAX_FOLLOW_UP_FREE_TEXT_LENGTH = 600;
/**
 * The composed answer (selected options plus the free text) stored in
 * `project_brief_parses.follow_up_answer`. Enforced by the start action and again by the worker,
 * which refuses a longer one as `too_large` before any model call.
 */
export const MAX_FOLLOW_UP_ANSWER_LENGTH = 1000;

/**
 * What the panel asks when a `needs_detail` row carries no valid question (`follow_up` is NULL),
 * and what the worker repeats into the second draft's prompt in that case.
 */
export const PROJECT_BRIEF_FALLBACK_FOLLOW_UP_QUESTION =
  "What's the main thing you want to fix or change?";

// ── The persisted shape ────────────────────────────────────────────────────────────────

/**
 * One follow-up question, as stored in `project_brief_parses.follow_up` and as the panel renders
 * it. Every string is model-written, so it reaches a client as inert React text and nowhere else.
 *
 * ⚠ HOLDS NO DATES, AND MUST NOT ACQUIRE ONE (memory `reference_jsonb_date_type_lie`).
 */
export interface ProjectBriefFollowUp {
  readonly topic: ProjectBriefFollowUpTopic;
  readonly question: string;
  readonly options: readonly string[];
  readonly allowMultiple: boolean;
}

// ── The narrowing ──────────────────────────────────────────────────────────────────────

/** Options the app always adds itself; one the model wrote anyway is dropped, not doubled. */
const APP_OWNED_OPTIONS: ReadonlySet<string> = new Set(['something else', 'other']);

function narrowTopic(value: unknown): ProjectBriefFollowUpTopic | null {
  return PROJECT_BRIEF_FOLLOW_UP_TOPICS.find((topic) => topic.key === value)?.key ?? null;
}

function narrowQuestion(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const question = value.trim();
  return question.length > 0 && question.length <= MAX_FOLLOW_UP_QUESTION_LENGTH ? question : null;
}

/**
 * Trimmed options without the app-owned ones, or null when any entry is not a 1–40 character
 * string, two entries differ only by case, or fewer than 2 or more than 4 remain.
 */
function narrowOptions(value: unknown): string[] | null {
  if (!Array.isArray(value)) return null;
  const options: string[] = [];
  const seen = new Set<string>();
  for (const entry of value) {
    if (typeof entry !== 'string') return null;
    const option = entry.trim();
    if (option.length === 0 || option.length > MAX_FOLLOW_UP_OPTION_LENGTH) return null;
    const folded = option.toLowerCase();
    if (seen.has(folded)) return null;
    seen.add(folded);
    if (!APP_OWNED_OPTIONS.has(folded)) options.push(option);
  }
  if (options.length < MIN_FOLLOW_UP_OPTIONS || options.length > MAX_FOLLOW_UP_OPTIONS) {
    return null;
  }
  return options;
}

/**
 * THE narrowing for a follow-up question, used by the worker before it writes `follow_up` and by
 * the poll action when it reads it back. Returns a trimmed copy, or `null` — meaning "ask the
 * fallback question" — unless every bound holds:
 *   • `topic` is a key of {@link PROJECT_BRIEF_FOLLOW_UP_TOPICS};
 *   • the trimmed `question` is 1–{@link MAX_FOLLOW_UP_QUESTION_LENGTH} characters;
 *   • `options` holds strings whose trimmed length is 1–{@link MAX_FOLLOW_UP_OPTION_LENGTH},
 *     distinct ignoring case, and {@link MIN_FOLLOW_UP_OPTIONS}–{@link MAX_FOLLOW_UP_OPTIONS} of
 *     them remain once any "Something else" or "Other" (which the app adds) is dropped;
 *   • `allowMultiple` is a boolean.
 */
export function narrowProjectBriefFollowUp(value: unknown): ProjectBriefFollowUp | null {
  if (typeof value !== 'object' || value === null) return null;
  const candidate = value as Record<string, unknown>;
  const topic = narrowTopic(candidate.topic);
  const question = narrowQuestion(candidate.question);
  const options = narrowOptions(candidate.options);
  const { allowMultiple } = candidate;
  if (topic === null || question === null || options === null) return null;
  if (typeof allowMultiple !== 'boolean') return null;
  return { topic, question, options, allowMultiple };
}
