import { APICallError, NoObjectGeneratedError, TypeValidationError } from 'ai';
import {
  companiesRepository,
  companyBillingRepository,
  projectBriefParsesRepository,
  referenceDataRepository,
} from '@balo/db';
import {
  isSessionOwnedProjectDocumentKey,
  MAX_PARSE_DOCUMENT_BYTES,
  MAX_PARSE_INPUT_BYTES,
  MAX_TEXT_DOCUMENT_BYTES,
  MAX_TEXT_DOCUMENTS_TOTAL_BYTES,
  MAX_BRIEF_PRODUCT_SLUGS,
  MAX_FOLLOW_UP_ANSWER_LENGTH,
  MAX_PROJECT_DESCRIPTION_TEXT_LENGTH,
  narrowModelBriefFacts,
  narrowProjectBriefFollowUp,
  PROJECT_DOCUMENT_CONTENT_TYPES,
  isTextProjectDocumentContentType,
  type AiInjectionSignal,
  type ProjectDocumentContentType,
} from '@balo/shared/project-requests';
import { createLogger } from '@balo/shared/logging';
import { effectiveCompanyCountry } from '@balo/shared/tax';
import { orderAiInjectionSignals } from '@balo/shared/project-requests';
import type { AiInjectionAnalytics } from '@balo/analytics/events';
import { getR2ObjectBytes, headR2Object } from '../../lib/storage/r2.js';
import { mapWithConcurrency } from '../../lib/map-with-concurrency.js';
import {
  AiModelNotAllowedError,
  LlmOutputTruncatedError,
  type AiClient,
  type AiFileMediaType,
} from '../ai/index.js';
import {
  PROJECT_BRIEF_CANARY,
  scanAiOutput,
  toInjectionAnalytics,
} from '../ai/injection-signals.js';
import {
  raiseAiInjectionSignal,
  resolveRequesterSubject,
} from '../ai/raise-ai-injection-signal.js';
import {
  resolveProjectBriefModel,
  PROJECT_BRIEF_MAX_OUTPUT_TOKENS,
  PROJECT_BRIEF_BUDGET_INPUT_TOKENS,
} from './config.js';
import {
  briefParsePrompt,
  briefFromCasePrompt,
  briefParseOutputSchema,
  sanitizePromptFileName,
  type BriefParseOutput,
  type RenderedBriefPrompt,
} from './prompts.js';
import {
  buildProductChoices,
  buildProductLabelIndex,
  buildTaxonomyChoices,
  deriveUnmatchedLabels,
  mapSlugsToIds,
  resolveLabelsToProducts,
  type TaxonomyChoice,
} from './taxonomy-mapping.js';
import { projectBriefNoopResult, projectBriefCaseNoopResult } from './noop-fallback.js';
import { loadCaseSource } from './case-source.js';
import { loadFollowUpContext, resolveBriefOutcome } from './follow-up.js';
import { ProjectBriefParseError } from './errors.js';
import { scanPdfHiddenText } from './pdf-hidden-text.js';
import { scanTextHiddenChars, scanTypedTextHiddenChars } from './text-hidden-chars.js';
import { trackProjectBriefParseCompleted } from './completion-event.js';
import { decodeHtmlEntities } from './decode-entities.js';

const log = createLogger('project-brief-parse');

/**
 * Log an R2 failure WITHOUT any chance of an `r2Key` reaching Axiom (plan §12.10; fix round F6).
 *
 * ⚠ `error.name`, NOT `error.message`. An `@aws-sdk/client-s3` error message is vendor text we do
 * not control and an S3-compatible service is entitled to echo the key back inside it — so the
 * message is not a safe field here even though our own throws no longer name the key. The name
 * (`NoSuchKey`, `AccessDenied`, `TimeoutError`, …) is what actually makes this actionable.
 */
function logR2Failure(parseId: string, error: unknown, message: string): void {
  log.error({ parseId, errorName: error instanceof Error ? error.name : 'unknown' }, message);
}

// `ProjectBriefParseError` lives in `errors.ts` (not here) to avoid a circular import with
// `case-source.ts`; re-exported so every existing importer of it from this module is unaffected.
export { ProjectBriefParseError };

export interface ParseDeps {
  readonly ai: AiClient;
  /** The clock, so a test can pin "today" for the deadline reading. Defaults to the real one. */
  readonly now?: () => Date;
}

/** The persisted row this worker operates on. */
type ParseRow = Awaited<ReturnType<typeof projectBriefParsesRepository.findById>> & object;

/** `text/vtt` reaches the model as `text/plain`; every other stored type passes through. */
function toModelMediaType(contentType: ProjectDocumentContentType): AiFileMediaType {
  return contentType === 'text/vtt' ? 'text/plain' : contentType;
}

/** One document's bytes, ready to hand to the model. */
interface ParseFilePart {
  data: Uint8Array;
  mediaType: AiFileMediaType;
  filename: string;
}

/**
 * Gate 3 (Ruling A, worker-side re-guard). Every key must sit under
 * `project-documents/{row.companyId}/{row.requestedByUserId}/` — derived from the ROW, never
 * from a payload (there is none; the job carries only `{ parseId }`).
 *
 * ⚠⚠ BAL-254 W9 — THE **SHARED** PREDICATE, NOT A LOCAL ONE. This used to be a hand-rolled
 * prefix string plus `startsWith`, with no shape check — i.e. exactly the "third definition of
 * the tenant boundary" that `@balo/shared`'s `document-key.ts` docblock warns is a cross-tenant
 * R2 read waiting to happen. One definition now serves both apps, and `apps/web`'s
 * `project-brief-boundaries-single-caller.test.ts` (which walks `apps/api/src` too) pins this
 * call site. Note the shape check is a genuine TIGHTENING here: a key must now BE a
 * `project-documents/{uuid}/{uuid}/{uuid}`, not merely start with the owner prefix.
 */
function assertOwnerScopedKeys(row: ParseRow, parseId: string): void {
  const owner = { companyId: row.companyId, userId: row.requestedByUserId };
  for (const doc of row.sourceDocuments) {
    if (!isSessionOwnedProjectDocumentKey(doc.r2Key, owner)) {
      log.error(
        { parseId },
        'Project brief parse rejected — source document key outside owner scope'
      );
      throw new ProjectBriefParseError('unreadable', 'Source document key outside owner scope');
    }
  }
}

/**
 * ⚠⚠ FIX ROUND F1 — MEMORY-EXHAUSTION DoS. Two passes, and the second one is the real gate.
 *
 * Pass 1 sums the DECLARED `sizeBytes` — a cheap pre-filter over a number the CLIENT put there:
 * `createPresignedProjectDocumentUpload` signs a `PutObjectCommand` with no `ContentLength`
 * condition, and `confirmProjectDocumentUploadAction`'s HEAD check is a SEPARATE client-initiated
 * call that an attacker simply skips. Presign → PUT 2 GB to your own legitimate key → never
 * confirm → start a parse declaring `sizeBytes: 1024`: every tenant gate passes honestly (the key
 * really is yours) and this worker — which shares a process with payments, notifications and
 * meetings, at concurrency 3 — buffers 2 GB per file.
 *
 * Pass 2 therefore HEADs every key and accumulates R2's OWN `ContentLength`, refusing on BOTH
 * the PER-FILE cap and the RUNNING total, BEFORE any `GetObject`. The HEAD also yields the type R2
 * STORED each object under, which — not the client's declaration — decides whether it is text
 * (BAL-721): a text file is held to {@link MAX_TEXT_DOCUMENT_BYTES} per file and
 * {@link MAX_TEXT_DOCUMENTS_TOTAL_BYTES} across the parse. This mirrors the guard
 * `confirm-project-document-upload.ts` already applies at upload time; it is here because
 * confirm is skippable and this is not.
 *
 * ⚠ BAL-254 W3 — THE PER-FILE CHECK IS NOT REDUNDANT WITH THE TOTAL. Only the running total was
 * checked, so a single object of any size up to 10 MB passed both gates while DECLARING a
 * kilobyte — the 5 MB per-file cap the uploader promises, and `documentRefSchema` bounds against
 * the DECLARATION, was never enforced against real bytes anywhere.
 */
async function statSourceDocuments(
  row: ParseRow,
  parseId: string
): Promise<ProjectDocumentContentType[]> {
  const declaredTotal = row.sourceDocuments.reduce((sum, doc) => sum + doc.sizeBytes, 0);
  if (declaredTotal > MAX_PARSE_INPUT_BYTES) {
    throw new ProjectBriefParseError('too_large', 'Declared source document bytes exceed the cap');
  }

  // Order is load-bearing: the running totals must stop at the first file that breaches, so this
  // is strictly sequential (`mapWithConcurrency` at limit 1; a rejection stops later claims).
  const charge = createByteBudget();
  return mapWithConcurrency(row.sourceDocuments, 1, async (doc) => {
    let head: Awaited<ReturnType<typeof headR2Object>>;
    try {
      head = await headR2Object(doc.r2Key);
    } catch (error) {
      logR2Failure(parseId, error, 'Project brief parse — R2 HEAD failed');
      throw new ProjectBriefParseError(
        'unreadable',
        'Failed to stat a source document in R2',
        error
      );
    }
    const contentType = resolveStoredContentType(head.contentType, doc.contentType);
    charge(head.size, contentType);
    return contentType;
  });
}

/**
 * The type a document is treated as: the one R2 STORED it under when that is allow-listed, the
 * row's declared one when R2 holds none, and `unreadable` for a stored type outside the list. A
 * mismatch between declared and stored goes with the stored type — a client cannot label a PDF
 * `text/plain` to dodge the PDF scan, or a large file `text/plain` to dodge the binary caps'
 * accounting.
 */
function resolveStoredContentType(
  stored: string | undefined,
  declared: ProjectDocumentContentType
): ProjectDocumentContentType {
  if (stored === undefined) return declared;
  const match = PROJECT_DOCUMENT_CONTENT_TYPES.find((type) => type === stored);
  if (match === undefined) {
    throw new ProjectBriefParseError('unreadable', 'A source document has an unsupported type');
  }
  return match;
}

/**
 * The byte budgets of one parse, charged per document as its real size is learned. Returns the
 * charge function; it throws `too_large` at the first breach of the per-file cap, the whole-parse
 * ceiling, or — for text documents — the tighter per-file and total text caps.
 */
function createByteBudget(): (size: number, contentType: ProjectDocumentContentType) => void {
  let total = 0;
  let textTotal = 0;
  return (size, contentType) => {
    if (size > MAX_PARSE_DOCUMENT_BYTES) {
      throw new ProjectBriefParseError(
        'too_large',
        'A source document exceeds the per-file byte cap'
      );
    }
    total += size;
    if (total > MAX_PARSE_INPUT_BYTES) {
      throw new ProjectBriefParseError('too_large', 'Source document bytes exceed the cap');
    }
    if (!isTextProjectDocumentContentType(contentType)) return;
    if (size > MAX_TEXT_DOCUMENT_BYTES) {
      throw new ProjectBriefParseError('too_large', 'A text document exceeds the text byte cap');
    }
    textTotal += size;
    if (textTotal > MAX_TEXT_DOCUMENTS_TOTAL_BYTES) {
      throw new ProjectBriefParseError('too_large', 'Text document bytes exceed the text cap');
    }
  };
}

/**
 * Read every source document's bytes, sequentially (≤4 files; concurrency buys nothing and makes
 * the byte accounting racier). `contentTypes` are the STORED types from {@link statSourceDocuments}.
 *
 * ⚠ THE CAPS ARE RE-CHECKED INSIDE THE LOOP (fix round F1). A post-loop check reads every object
 * first, so a HEAD that lied — or an object swapped between the HEAD and the GET — would still be
 * fully buffered before anyone objected. The running totals stop at the first file that breaches.
 */
async function readSourceDocuments(
  row: ParseRow,
  parseId: string,
  contentTypes: readonly ProjectDocumentContentType[]
): Promise<ParseFilePart[]> {
  const charge = createByteBudget();
  // Strictly sequential (limit 1): the byte accounting stops at the first breach.
  return mapWithConcurrency(row.sourceDocuments, 1, async (doc, index): Promise<ParseFilePart> => {
    const contentType = contentTypes[index] ?? doc.contentType;
    let bytes: Uint8Array;
    try {
      bytes = await getR2ObjectBytes(doc.r2Key);
    } catch (error) {
      logR2Failure(parseId, error, 'Project brief parse — R2 read failed');
      throw new ProjectBriefParseError(
        'unreadable',
        'Failed to read a source document from R2',
        error
      );
    }
    charge(bytes.byteLength, contentType);
    return { data: bytes, mediaType: toModelMediaType(contentType), filename: doc.fileName };
  });
}

/** Everything `generateBrief` needs, regardless of which arm produced it. */
interface ParseSource {
  readonly prompt: RenderedBriefPrompt;
  readonly files: readonly ParseFilePart[];
  readonly noopFallback: () => BriefParseOutput;
  /** Hidden-text findings from the documents and the typed text; empty for the case arm. */
  readonly hiddenText: { readonly signals: readonly AiInjectionSignal[] };
  /** Sanitised file names for the admin alert; empty for the case arm. */
  readonly alertFileNames: readonly string[];
  /** BAL-724 — true only for a requester's first draft, the one draft that may ask a question. */
  readonly allowFollowUp: boolean;
  /** BAL-725 — true only for a requester arm; the case arm stores no facts. */
  readonly factsAllowed: boolean;
  /** BAL-725 — the client's own typed words, the only text a deadline quote may come from. */
  readonly typedTexts: readonly (string | null)[];
  /** BAL-725 — the client's country, or null; with none, a guessed deadline is never stored. */
  readonly countryCode: string | null;
}

/**
 * BAL-724 — the start action caps the typed text and the follow-up answer; a row holding more is
 * refused here, before any R2 read or model call.
 */
function assertTypedInputWithinCaps(row: ParseRow): void {
  if ((row.sourceText?.length ?? 0) > MAX_PROJECT_DESCRIPTION_TEXT_LENGTH) {
    throw new ProjectBriefParseError('too_large', 'Typed description exceeds the text cap');
  }
  if ((row.followUpAnswer?.length ?? 0) > MAX_FOLLOW_UP_ANSWER_LENGTH) {
    throw new ProjectBriefParseError('too_large', 'Follow-up answer exceeds the answer cap');
  }
}

/**
 * BAL-725 — the client's country for the deadline anchor: billing details win over the company's
 * own (ADR-1066). A read failure, or no country held, is `null`: the client's words stay as typed.
 */
async function loadClientCountry(row: ParseRow, parseId: string): Promise<string | null> {
  try {
    const [company, billing] = await Promise.all([
      companiesRepository.findById(row.companyId),
      companyBillingRepository.findByCompanyId(row.companyId),
    ]);
    return effectiveCompanyCountry(billing?.countryCode, company?.countryCode);
  } catch (error) {
    log.warn(
      { parseId, error: error instanceof Error ? error.message : String(error) },
      'Project brief parse — client country unavailable for the deadline'
    );
    return null;
  }
}

/** Today's date, ISO `YYYY-MM-DD`, from the clock the deps carry. */
function todayIso(now: () => Date): string {
  return now().toISOString().slice(0, 10);
}

/**
 * The requester arm (BAL-254, BAL-724): the typed-input caps, Gate 3, the byte cap, the real
 * read (nothing to read for a text-only row), the follow-up round, then the requester prompt.
 */
async function loadRequesterSource(
  row: ParseRow,
  parseId: string,
  tagChoices: readonly TaxonomyChoice[],
  productChoices: readonly TaxonomyChoice[],
  today: string
): Promise<ParseSource> {
  assertTypedInputWithinCaps(row);
  assertOwnerScopedKeys(row, parseId);
  const contentTypes = await statSourceDocuments(row, parseId);
  const files = await readSourceDocuments(row, parseId, contentTypes);
  const fileNames = files.map((f) => f.filename);
  const pdfScan = await scanPdfHiddenText(files, parseId);
  const hiddenText = {
    signals: [
      ...pdfScan.signals,
      ...scanTextHiddenChars(files, parseId).signals,
      ...scanTypedTextHiddenChars([row.sourceText, row.followUpAnswer], parseId).signals,
    ],
  };
  const followUp = await loadFollowUpContext(row, parseId);
  const allowFollowUp = row.followUpAnswer === null;
  const countryCode = await loadClientCountry(row, parseId);
  return {
    prompt: briefParsePrompt({
      tagChoices,
      productChoices,
      fileNames,
      clientText: row.sourceText,
      followUp,
      allowFollowUp,
      today,
      countryCode,
    }),
    files,
    noopFallback: () => projectBriefNoopResult(fileNames),
    hiddenText,
    alertFileNames: fileNames.map(sanitizePromptFileName),
    allowFollowUp,
    factsAllowed: true,
    typedTexts: [row.sourceText, row.followUpAnswer],
    countryCode,
  };
}

/**
 * The case arm (BAL-589): the case gate + history build (`loadCaseSource`), then the
 * from-case prompt. `files` is always `[]` — the case arm is text-only.
 */
async function loadCaseParseSource(
  row: ParseRow,
  parseId: string,
  tagChoices: readonly TaxonomyChoice[],
  productChoices: readonly TaxonomyChoice[]
): Promise<ParseSource> {
  const caseSource = await loadCaseSource(row, parseId);
  return {
    prompt: briefFromCasePrompt({
      tagChoices,
      productChoices,
      caseTitle: caseSource.caseTitle,
      historyText: caseSource.historyText,
    }),
    files: [],
    noopFallback: () => projectBriefCaseNoopResult(caseSource.caseTitle),
    hiddenText: { signals: [] },
    alertFileNames: [],
    allowFollowUp: false,
    factsAllowed: false,
    typedTexts: [],
    countryCode: null,
  };
}

/**
 * Dispatch on the row's source: a case source (`source_engagement_id` set) takes the
 * case arm; otherwise the requester arm. The CHECK
 * `project_brief_parses_requester_or_case_source` guarantees these are exhaustive and mutually
 * exclusive.
 */
async function loadParseSource(
  row: ParseRow,
  parseId: string,
  tagChoices: readonly TaxonomyChoice[],
  productChoices: readonly TaxonomyChoice[],
  today: string
): Promise<ParseSource> {
  if (row.sourceEngagementId === null) {
    return loadRequesterSource(row, parseId, tagChoices, productChoices, today);
  }
  return loadCaseParseSource(row, parseId, tagChoices, productChoices);
}

/** The model call's outcome — the value plus the provenance/usage the row records. */
interface BriefGeneration {
  readonly value: BriefParseOutput;
  readonly audit: {
    modelId: string;
    modelVersion: string | null;
    promptId: string;
    promptVersion: string;
  };
  readonly usage: { inputTokens: number | null; outputTokens: number | null };
}

/** Provider wordings for an input that does not fit the model's context window. */
const CONTEXT_LENGTH_PATTERN =
  /prompt is too long|context length|context window|maximum context|too many tokens/i;

/**
 * True when the provider rejected the request because the documents plus the prompt exceed the
 * model's context window. Deterministic, so a retry cannot help: it is classified `too_large`.
 */
function isContextLengthError(error: unknown): boolean {
  return APICallError.isInstance(error) && CONTEXT_LENGTH_PATTERN.test(error.message);
}

/**
 * Resolve the model and call it, mapping each error class to its `ProjectBriefFailureReason`.
 *
 * ⚠ THE RETRYABILITY SPLIT LIVES HERE. `AiModelNotAllowedError` (misconfiguration) and
 * `LlmOutputTruncatedError` (deterministic) become `ProjectBriefParseError`s, which the job layer
 * re-throws as `UnrecoverableError`. An invalid structured output is left as the RAW SDK error so
 * BullMQ's two attempts can have a go — generation is stochastic.
 *
 * ⚠ EXTRACTED ONLY TO SHED COGNITIVE COMPLEXITY (SonarJS caps `runProjectBriefParse` at 15).
 * Behaviour is byte-for-byte the inlined version's.
 */
async function generateBrief(input: {
  ai: AiClient;
  parseId: string;
  prompt: RenderedBriefPrompt;
  files: readonly ParseFilePart[];
  noopFallback: () => BriefParseOutput;
}): Promise<BriefGeneration> {
  const { ai, parseId, prompt, files, noopFallback } = input;

  let modelId: string;
  try {
    modelId = resolveProjectBriefModel();
  } catch (error) {
    if (error instanceof AiModelNotAllowedError) {
      log.error({ parseId, error: error.message }, 'Project brief parse — model not allowed');
      throw new ProjectBriefParseError('model_unavailable', error.message, error);
    }
    throw error;
  }

  try {
    const result = await ai.generateObject({
      modelId,
      schema: briefParseOutputSchema,
      system: prompt.system,
      prompt: prompt.user,
      maxOutputTokens: PROJECT_BRIEF_MAX_OUTPUT_TOKENS,
      promptId: prompt.promptId,
      promptVersion: prompt.promptVersion,
      files: files.map((f) => ({ data: f.data, mediaType: f.mediaType, filename: f.filename })),
      noopFallback,
    });
    return { value: result.value, audit: result.audit, usage: result.usage };
  } catch (error) {
    if (error instanceof LlmOutputTruncatedError) {
      throw new ProjectBriefParseError('truncated', error.message, error);
    }
    if (isContextLengthError(error)) {
      log.warn(
        { parseId, errorName: 'APICallError' },
        'Project brief parse — input exceeds context'
      );
      throw new ProjectBriefParseError(
        'too_large',
        'Source documents exceed the model context',
        error
      );
    }
    if (error instanceof NoObjectGeneratedError || error instanceof TypeValidationError) {
      // Retryable — generation is stochastic, let BullMQ's 2 attempts have a go.
      //
      // ⚠ `error.name`, NOT `error.message` (fix round F6, same class). `TypeValidationError`'s
      // message embeds THE VALUE THAT FAILED — i.e. raw model output, which plan §12.10 forbids
      // logging. The error class is the diagnostic; the payload is not.
      log.warn(
        { parseId, errorName: error.name },
        'Project brief parse — model returned an invalid structured output'
      );
    }
    throw error;
  }
}

/**
 * Re-read the row and answer whether it is still un-completed (BAL-254 W8).
 *
 * A missing row counts as NOT claimable: it was soft-deleted or never existed, and either way
 * there is nothing left to spend a model call on.
 */
async function isStillClaimable(parseId: string): Promise<boolean> {
  const row = await projectBriefParsesRepository.findById(parseId);
  return row?.completedAt === null;
}

/**
 * BAL-254 / BAL-589 — the worker's orchestration. Steps, in order:
 *  1. Load the row (idempotent no-op if already terminal).
 *  2. Load the live taxonomy (needed to render either arm's prompt).
 *  3. Load the parse source — the requester arm (Gate 3, the byte cap, the real read) or the
 *     case arm (the case gate + the history build), dispatched on `source_engagement_id`.
 *  4. Re-check the row is still claimable (W8 — never spend a paid call on a settled row).
 *  5. Call the model (multimodal for documents, text-only otherwise; schema-bound either way).
 *  5a. Outcome: `insufficient_content` stores `no_project_content` and returns (BAL-708);
 *      `needs_detail` stores the follow-up question and returns (BAL-724).
 *  6. Usable-output floor.
 *  7. Slug → id mapping + the unmatched-label footnote.
 *  8. Persist the outcome.
 *
 * Non-retryable classifications (mapped by the CALLER — `jobs/project-brief-parse.ts` — to
 * BullMQ's `UnrecoverableError`) are thrown as `ProjectBriefParseError`; a transient/stochastic
 * failure (an invalid structured output) is a plain error so BullMQ's 2 attempts can retry.
 */
export async function runProjectBriefParse(parseId: string, deps: ParseDeps): Promise<void> {
  const row = await projectBriefParsesRepository.findById(parseId);
  if (row === undefined) {
    // No row — never retryable. The worker maps this to UnrecoverableError.
    throw new ProjectBriefParseError('unknown', `No project_brief_parses row for ${parseId}`);
  }
  if (row.completedAt !== null) {
    // Idempotent re-delivery — the CAS already made this a no-op at the repository layer, but
    // there's no point re-reading R2 / re-calling the model for a row already settled.
    return;
  }

  // ── Live taxonomy ─────────────────────────────────────────────────────────────────────────
  const vertical = await referenceDataRepository.getSalesforceVertical();
  const [tagGroups, productCats] = await Promise.all([
    referenceDataRepository.getProjectTagsByVertical(vertical.id),
    referenceDataRepository.getProductsForBriefMapping(vertical.id),
  ]);
  const tagChoices = buildTaxonomyChoices(tagGroups);
  const productChoices = buildProductChoices(productCats);
  const productLabelIndex = buildProductLabelIndex(productChoices);

  const today = todayIso(deps.now ?? (() => new Date()));

  // ── The parse source — the requester's input or a case, never both (CHECK) ──────
  const source = await loadParseSource(row, parseId, tagChoices, productChoices, today);

  // ── The model call ────────────────────────────────────────────────────────────────────────
  // ⚠⚠ BAL-254 W8 — LAST CHANCE TO NOT SPEND AN OPUS CALL. The row was claimable when this job
  // started, but the web action races us: if `postBaloApiJson` times out AFTER the api enqueued,
  // `startProjectBriefParseAction` wins the CAS with `enqueue_failed` while this job is already
  // reading R2. The parse then ran to completion and `markSucceeded` no-op'd on the CAS — the
  // user saw an error and the paid call was spent anyway. One SELECT here is orders of magnitude
  // cheaper than the call it can avoid.
  //
  // ⚠ Not a lock and not a claim — the row can still go terminal DURING the call. This narrows
  // the window from "the whole parse" to "the model call"; it does not close it, and it does not
  // need to (the CAS is what keeps the outcome correct either way).
  if (!(await isStillClaimable(parseId))) {
    log.info({ parseId }, 'Project brief parse abandoned before the model call — row is terminal');
    return;
  }

  const { value, audit, usage } = await generateBrief({
    ai: deps.ai,
    parseId,
    prompt: source.prompt,
    files: source.files,
    noopFallback: source.noopFallback,
  });

  // Before the outcome branch: the tokens are spent whatever the model decided, so a huge
  // unrelated upload that ends as `no_project_content` still trips the budget warning.
  warnIfOverInputBudget(parseId, usage);

  // Before the outcome branch, so an `insufficient_content` result is scanned too. Raised once per
  // job; a canary hit is withheld as a classified, unretried failure.
  const injection = await assessBriefOutput({ row, parseId, value, audit, source });
  if (injection.canaryHit) {
    throw new ProjectBriefParseError(
      'invalid_output',
      'Prompt canary found in the model output',
      undefined,
      injection.analytics
    );
  }

  await persistOutcome({
    parseId,
    value,
    audit,
    usage,
    tagChoices,
    productChoices,
    productLabelIndex,
    injection: injection.analytics,
    outputFlagged: injection.outputFlagged,
    allowFollowUp: source.allowFollowUp,
    factsAllowed: source.factsAllowed,
    typedTexts: source.typedTexts,
    countryCode: source.countryCode,
    today,
  });
}

/** Everything the terminal write of a model answer needs. */
interface ModelAnswer {
  readonly parseId: string;
  readonly value: BriefParseOutput;
  readonly audit: BriefGeneration['audit'];
  readonly usage: BriefGeneration['usage'];
  readonly tagChoices: readonly TaxonomyChoice[];
  readonly productChoices: readonly TaxonomyChoice[];
  readonly productLabelIndex: ReturnType<typeof buildProductLabelIndex>;
  readonly injection: AiInjectionAnalytics;
  readonly factsAllowed: boolean;
  readonly typedTexts: readonly (string | null)[];
  readonly countryCode: string | null;
  readonly today: string;
}

/**
 * The outcome branch (BAL-708, BAL-724). ⚠ NEITHER NON-DRAFT OUTCOME IS A THROW: a
 * `ProjectBriefParseError` becomes an `UnrecoverableError`, and the failed handler records
 * neither the model nor the usage. The outcome wins even if the model also filled the text
 * fields — that text is never persisted.
 */
async function persistOutcome(
  input: ModelAnswer & { allowFollowUp: boolean; outputFlagged: boolean }
): Promise<void> {
  const outcome = resolveBriefOutcome(input.value.outcome, input.allowFollowUp);
  if (outcome === 'needs_detail') {
    await persistNeedsDetail({
      ...input,
      withholdQuestion: input.value.suspectedInjection || input.outputFlagged,
    });
    return;
  }
  if (outcome === 'insufficient_content') {
    await persistNoProjectContent({
      ...input,
      coercedFromNeedsDetail: input.value.outcome === 'needs_detail',
    });
    return;
  }
  // A flagged draft keeps no facts, like a withheld question: they came from the same output.
  const flagged = input.value.suspectedInjection || input.outputFlagged;
  await persistDraftedBrief({ ...input, factsAllowed: input.factsAllowed && !flagged });
}

/**
 * Scan the model's output (and merge in the PDF hidden-text findings), then raise the one admin
 * alert for this job. Returns what the completion events carry, whether the output scan fired
 * and whether the canary leaked.
 * Logs and alerts carry signal names only, never the output.
 */
async function assessBriefOutput(input: {
  row: ParseRow;
  parseId: string;
  value: BriefParseOutput;
  audit: BriefGeneration['audit'];
  source: ParseSource;
}): Promise<{ analytics: AiInjectionAnalytics; outputFlagged: boolean; canaryHit: boolean }> {
  const { row, parseId, value, audit, source } = input;
  const outputSignals = scanAiOutput({
    canary: PROJECT_BRIEF_CANARY,
    texts: [
      value.title,
      value.descriptionMarkdown,
      ...value.tagSlugs,
      ...value.productSlugs,
      ...value.unmatchedTagLabels,
      ...value.unmatchedProductLabels,
      value.followUp.question,
      ...value.followUp.options,
      ...value.facts.flatMap((fact) => [fact.key, fact.value, fact.basis, fact.quote]),
      ...value.quickQuestions,
    ].map(decodeHtmlEntities),
  });
  const signals = orderAiInjectionSignals([...outputSignals, ...source.hiddenText.signals]);
  await raiseAiInjectionSignal({
    job: 'brief_parse',
    sourceId: parseId,
    signals,
    fileNames: source.alertFileNames,
    promptVersion: audit.promptVersion,
    resolveSubject: () => resolveRequesterSubject(row.companyId, row.requestedByUserId),
  });
  return {
    analytics: toInjectionAnalytics(signals, value.suspectedInjection),
    outputFlagged: outputSignals.length > 0,
    canaryHit: signals.includes('canary'),
  };
}

/** Budget observability: flag a model call whose input crossed the per-parse threshold. */
function warnIfOverInputBudget(parseId: string, usage: BriefGeneration['usage']): void {
  if (usage.inputTokens !== null && usage.inputTokens > PROJECT_BRIEF_BUDGET_INPUT_TOKENS) {
    log.warn(
      { parseId, inputTokens: usage.inputTokens, outputTokens: usage.outputTokens },
      'Project brief parse — input tokens exceeded the budget-observability threshold'
    );
  }
}

/**
 * The model's `needs_detail` outcome (BAL-724): a stored, non-retried failure carrying the
 * question. A question that breaks a limit, or comes from an output suspected of following
 * injected instructions, is stored as NULL, and the panel asks the fallback.
 */
async function persistNeedsDetail(
  input: ModelAnswer & { withholdQuestion: boolean }
): Promise<void> {
  const { parseId, value, audit, usage, injection, withholdQuestion } = input;
  const followUp = withholdQuestion
    ? null
    : narrowProjectBriefFollowUp({
        ...value.followUp,
        question: decodeHtmlEntities(value.followUp.question),
        options: value.followUp.options.map(decodeHtmlEntities),
      });
  const row = await projectBriefParsesRepository.markFailed({
    parseId,
    failureReason: 'needs_detail',
    followUp,
    audit,
    usage,
  });
  trackProjectBriefParseCompleted(row, injection);
  if (row === undefined) return;
  log.info(
    {
      parseId,
      modelId: audit.modelId,
      inputTokens: usage.inputTokens,
      outputTokens: usage.outputTokens,
      promptVersion: audit.promptVersion,
      usedFallback: followUp === null,
    },
    'Project brief parse needs detail'
  );
}

/**
 * The model's `insufficient_content` outcome: a stored, non-retried failure that keeps the audit.
 * A `needs_detail` answer to a draft that may not ask lands here too.
 */
async function persistNoProjectContent(
  input: ModelAnswer & { coercedFromNeedsDetail: boolean }
): Promise<void> {
  const { parseId, audit, usage, injection, coercedFromNeedsDetail } = input;
  const row = await projectBriefParsesRepository.markFailed({
    parseId,
    failureReason: 'no_project_content',
    audit,
    usage,
  });
  trackProjectBriefParseCompleted(row, injection);
  if (row === undefined) return;
  log.info(
    {
      parseId,
      modelId: audit.modelId,
      inputTokens: usage.inputTokens,
      outputTokens: usage.outputTokens,
      promptVersion: audit.promptVersion,
      ...(coercedFromNeedsDetail ? { coercedFromNeedsDetail } : {}),
    },
    'Project brief parse found no project content'
  );
}

/** The drafted outcome: floor check, slug mapping and the terminal write. */
async function persistDraftedBrief(input: ModelAnswer): Promise<void> {
  const {
    parseId,
    value,
    audit,
    usage,
    tagChoices,
    productChoices,
    productLabelIndex,
    injection,
    factsAllowed,
    typedTexts,
    countryCode,
    today,
  } = input;
  const title = decodeHtmlEntities(value.title);
  const descriptionMarkdown = decodeHtmlEntities(value.descriptionMarkdown);

  // ── Usable-output floor ──────────────────────────────────────────────────────────────────
  if (title.trim().length < 3 || descriptionMarkdown.trim().length === 0) {
    throw new ProjectBriefParseError(
      'empty_extraction',
      'Model output below the usable floor',
      undefined,
      injection
    );
  }

  // ── Slug → id mapping (D5; products also resolve by alias, BAL-592) ──────────────────────
  const tagMapping = mapSlugsToIds(value.tagSlugs, tagChoices);
  const productMapping = mapSlugsToIds(value.productSlugs, productChoices);

  // ⚠⚠ BAL-254 W4 — THE FOOTNOTE IS DERIVED FROM THE ACTUAL MAPPING FAILURES, not from the
  // model's self-report alone. `unmatchedSlugs` used to be computed and discarded while the
  // persisted labels came straight from `value.unmatched*Labels`, so a slug that missed the live
  // taxonomy and was NOT self-reported disappeared without trace — the exact silent drop this
  // footnote exists to prevent. Both sources are unioned; see `deriveUnmatchedLabels`.
  const unmatchedTagLabels = deriveUnmatchedLabels(
    tagMapping.unmatchedSlugs,
    value.unmatchedTagLabels.map(decodeHtmlEntities)
  );
  // Products only: a missed slug or model-reported label that exactly matches a live product name
  // or alias becomes that product's id; only what still failed reaches the footnote.
  const resolution = resolveLabelsToProducts(
    productMapping.unmatchedSlugs,
    value.unmatchedProductLabels.map(decodeHtmlEntities),
    productLabelIndex,
    { selectedIds: new Set(productMapping.ids), maxIds: MAX_BRIEF_PRODUCT_SLUGS }
  );
  const liveProductIds = new Set(productChoices.map((c) => c.id));
  const productIds = [...new Set([...productMapping.ids, ...resolution.productIds])]
    .filter((id) => liveProductIds.has(id))
    .slice(0, MAX_BRIEF_PRODUCT_SLUGS);
  const unmatchedProductLabels = deriveUnmatchedLabels(
    resolution.unresolvedSlugs,
    resolution.unresolvedLabels
  );

  // BAL-725 — requester drafts only; the case arm stores none. The values are decoded first so
  // the quote is compared with the client's own characters.
  const briefFacts = factsAllowed
    ? narrowModelBriefFacts(
        {
          facts: value.facts.map((fact) => ({
            ...fact,
            value: decodeHtmlEntities(fact.value),
            quote: decodeHtmlEntities(fact.quote),
          })),
          quickQuestions: value.quickQuestions,
        },
        { typedTexts, today, countryCode }
      )
    : undefined;

  const succeeded = await projectBriefParsesRepository.markSucceeded({
    parseId,
    result: {
      title,
      descriptionMarkdown,
      tagIds: tagMapping.ids,
      productIds,
      unmatchedTagLabels,
      unmatchedProductLabels,
      ...(briefFacts === undefined ? {} : { briefFacts }),
    },
    audit,
    usage,
  });
  trackProjectBriefParseCompleted(succeeded, injection);
  // A lost compare-and-set means another write already settled the row: nothing succeeded here.
  if (succeeded === undefined) return;

  log.info(
    {
      parseId,
      modelId: audit.modelId,
      inputTokens: usage.inputTokens,
      outputTokens: usage.outputTokens,
      aliasResolvedCount: resolution.resolvedCount,
      unmatchedProductCount: unmatchedProductLabels.length,
      ...(briefFacts === undefined
        ? {}
        : {
            factCount: Object.keys(briefFacts.facts).length,
            quickQuestionCount: briefFacts.quickQuestions.length,
            hasDeadlineQuote: briefFacts.deadline?.quote != null,
          }),
      promptVersion: audit.promptVersion,
    },
    'Project brief parse succeeded'
  );
}
