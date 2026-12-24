/**
 * project-requests/brief-parse (BAL-254) — THE shared contract for the AI-assisted project
 * brief parse: its caps, its CLOSED failure vocabulary, and the two shapes that cross a
 * package boundary (`ProjectBriefParseSourceDocument`, `ProjectBriefParseResult`).
 *
 * ── WHY IT LIVES IN `@balo/shared` ────────────────────────────────────────────────────
 * ALL THREE of `apps/web`, `apps/api` and `@balo/db` need it. `@balo/db` owns the table, but
 * `@balo/shared` must not import `@balo/db` (a client island that value-imports `@balo/db`
 * drags the `postgres` driver into the browser bundle and fails `next build` — memory
 * `reference_balo_db_client_bundle_footgun`), and the panel's polling hook is a client island.
 * So the vocabulary lives here and `schema/project-brief-parses.ts` imports it **type-only**,
 * exactly as `schema/admin-alerts.ts` imports `AdminAlertDetail`.
 *
 * ⚠ NO `.js` EXTENSIONS ON RELATIVE IMPORTS IN `packages/shared`. EVER
 * (memory `reference_balo_shared_no_js_extensions_in_reexports`).
 *
 * PURE. No I/O, no clock, no `server-only`.
 */

import type { ProjectBriefParseFacts } from './brief-facts';

// ── Caps ───────────────────────────────────────────────────────────────────────────────

/**
 * Total bytes across ALL source documents for one parse (D10 — the cost budget is enforced
 * as a BYTE ceiling and merely OBSERVED as a token count).
 *
 * ⚠ ENFORCED TWICE, WEB-SIDE **AND** WORKER-SIDE. The web check is the fast refusal; the
 * worker check is the real one, because the worker reads the bytes and the row it reads them
 * for may have been written by an older deploy.
 */
export const MAX_PARSE_INPUT_BYTES = 10 * 1024 * 1024;

/**
 * Bytes in ONE source document (BAL-254 W9/W3). THE single definition of the uploader's 5 MB
 * per-file cap: `actions/schemas.ts` and `lib/storage/project-document.ts` both re-export their
 * `MAX_DOCUMENT_BYTES` from here, and the worker enforces it against R2's OWN `ContentLength`.
 *
 * ⚠⚠ THE WORKER MUST CHECK IT PER FILE, NOT ONLY AS A RUNNING TOTAL. The declared `sizeBytes`
 * is client-supplied and the presigned PUT carries no `ContentLength` condition, so a single
 * real 9 MB object under a declared 1 KB key cleared BOTH the per-file zod bound (which sees
 * only the declaration) and the 10 MB running total. Memory stayed bounded — this is cost and
 * abuse, not DoS — but the 5 MB cap the product promises was simply not enforced against bytes.
 */
export const MAX_PARSE_DOCUMENT_BYTES = 5 * 1024 * 1024;

/**
 * Bytes in ONE text document (`text/plain`, `text/vtt`). Text reaches the model as tokens
 * (~4 bytes each), not as a parsed attachment, so it needs a tighter cap than a PDF: 500 KB is
 * ~125k tokens, and a long call transcript is under 100 KB. The uploader, the confirm action and
 * the worker all enforce it.
 */
export const MAX_TEXT_DOCUMENT_BYTES = 500_000;

/** {@link MAX_TEXT_DOCUMENT_BYTES} as users read it: decimal kilobytes ("500 KB"). */
export const MAX_TEXT_DOCUMENT_LABEL = `${Math.round(MAX_TEXT_DOCUMENT_BYTES / 1000)} KB`;

/**
 * Bytes across ALL text documents of one parse. Bound by the model's context window, not by the
 * per-file cap: one full-size text file leaves little room for a second, so a selection of
 * several large text files is refused as too large even when each file is within its own cap.
 */
export const MAX_TEXT_DOCUMENTS_TOTAL_BYTES = 600_000;

/**
 * Content types a project-request uploader accepts. THE single definition: the web zod schema,
 * the R2 presign/confirm allow-list and the draft's persisted-ref reader all derive from it,
 * and `ProjectBriefParseSourceDocument.contentType` is typed by it.
 */
export const PROJECT_DOCUMENT_CONTENT_TYPES = [
  'application/pdf',
  'image/png',
  'image/jpeg',
  'image/webp',
  'text/plain',
  'text/vtt',
] as const;

export type ProjectDocumentContentType = (typeof PROJECT_DOCUMENT_CONTENT_TYPES)[number];

/** True for the two text document types, which reach the model as `text/plain`. */
export function isTextProjectDocumentContentType(
  value: unknown
): value is 'text/plain' | 'text/vtt' {
  return value === 'text/plain' || value === 'text/vtt';
}

/**
 * Per-user parses per rolling hour. Enforced web-side as a DB count
 * (`projectBriefParsesRepository.countCreatedSince`) AND api-side as a Redis rate limit —
 * two independent counters, because the web count is the one a user can see the effect of and
 * the Redis one is the one that survives a direct API call.
 */
export const MAX_PARSES_PER_HOUR = 12;

/**
 * A `pending` row older than this reads as `timed_out` (D3 — DERIVED at read, never stored,
 * so no reaper job exists). 3 min deliberately exceeds the client's 2 min poll cap, so the
 * client gives up before the derivation does and the two never disagree on screen.
 */
export const PARSE_DEADLINE_MS = 3 * 60 * 1000;

/** Days an unsubmitted project-document upload survives before the retention sweep deletes it. */
export const UNSUBMITTED_DOCUMENT_RETENTION_DAYS = 60;

/** Days a `project_brief_parses` row survives before the retention sweep hard-deletes it. */
export const BRIEF_PARSE_RETENTION_DAYS = 60;

// ── Bounds on the model's structured output — display strings, not prose ───────────────

/** Matches `actions/schemas.ts`' `title` max, so a parsed title can never fail submit. */
export const MAX_BRIEF_TITLE_LENGTH = 120;
/**
 * The project description's VISIBLE-TEXT cap — the form's submit gate, measured as
 * `htmlToPlainText(html).length`. `apps/web`'s `DESCRIPTION_MAX_TEXT` is this constant; it lives
 * here so the brief prompt (`apps/api`) and the poll action that fits a generated draft to it
 * (`apps/web`) read the same number.
 */
export const MAX_PROJECT_DESCRIPTION_TEXT_LENGTH = 4000;
/**
 * What the brief prompt asks the model to aim for. Deliberately well under
 * {@link MAX_PROJECT_DESCRIPTION_TEXT_LENGTH}: a model cannot count characters exactly, and an
 * overshoot past the cap is trimmed by the poll action, which loses content.
 */
export const BRIEF_DESCRIPTION_TARGET_TEXT_LENGTH = 3000;
/**
 * Bound on the model's `descriptionMarkdown`.
 *
 * ⚠ THIS DOES **NOT** BOUND THE CONVERTED HTML, AND USED TO CLAIM IT DID (BAL-254 W7). The
 * markdown→HTML conversion both wraps text in tags AND escapes it, and escaping alone expands
 * up to 5× (`&` → `&amp;`), so 8000 markdown characters cannot be shown to stay inside
 * `schemas.ts`' 20000-character `description` cap. Pathological input is unreachable in
 * practice, but the failure mode — a brief that generates cleanly and then cannot be
 * SUBMITTED — is silent and terminal, so the real bound is enforced where the conversion
 * happens: `getProjectBriefParseAction` measures the OUTPUT against
 * {@link MAX_BRIEF_DESCRIPTION_HTML_LENGTH} and refuses the draft rather than delivering an
 * unsubmittable one.
 */
export const MAX_BRIEF_MARKDOWN_LENGTH = 8000;

/**
 * ⚠⚠ MUST EQUAL `actions/schemas.ts`' `description` max — it IS the submit gate, restated here
 * because the poll action has to measure against it BEFORE handing the client a draft. Pinned by
 * `apps/web/src/lib/project-request/actions/schemas.test.ts`.
 */
export const MAX_BRIEF_DESCRIPTION_HTML_LENGTH = 20000;
/** How many "we saw this concept but it is not in the taxonomy" labels may reach a human. */
export const MAX_UNMATCHED_LABELS = 8;
/** Each such label is a short noun phrase, never a sentence the model wrote. */
export const MAX_UNMATCHED_LABEL_LENGTH = 60;
/** Matches `actions/schemas.ts`' `tagIds` max. */
export const MAX_BRIEF_TAG_SLUGS = 19;
/** Matches `actions/schemas.ts`' `productIds` max. */
export const MAX_BRIEF_PRODUCT_SLUGS = 50;

// ── The closed failure vocabulary ──────────────────────────────────────────────────────

/**
 * THE closed set of failure reasons.
 *
 * ⚠⚠ FIXED LITERALS — NEVER A MODEL OR VENDOR MESSAGE. A provider string in this column
 * would (a) leak vendor internals to a client screen and (b) make the failure banner's copy
 * unpredictable. Every write site picks one of these; anything it cannot classify is
 * `'unknown'`.
 *
 * ⚠ TWO OF THESE ARE **DERIVED AT READ AND NEVER STORED** — `'timed_out'` (a still-pending row
 * past `PARSE_DEADLINE_MS`) and `'not_found'` (no row for this owner). They are members of the
 * same union because the client renders one banner over all of them; the database's
 * `failure_reason` column will never hold either.
 */
export const PROJECT_BRIEF_FAILURE_REASONS = [
  /** The api hop did not land — the row exists but no job was ever enqueued. */
  'enqueue_failed',
  /** An R2 read failed, or a document had no extractable content. */
  'unreadable',
  /** Total bytes exceeded `MAX_PARSE_INPUT_BYTES`. */
  'too_large',
  /** The model returned a title/description below the usable floor. */
  'empty_extraction',
  /** The model's object failed Zod on receipt. */
  'invalid_output',
  /** `finishReason === 'length'` — a partial artifact is never persisted. */
  'truncated',
  /** `AiModelNotAllowedError`, or any provider/config failure. */
  'model_unavailable',
  /** Case source: the worker's case gate failed (not live, not a case, or another company's). */
  'case_unavailable',
  /** Case source: the case has no messages and no transcripts to draft from. */
  'no_case_history',
  /** The model found no work an expert could scope in the source (prompt v4+). Stored. */
  'no_project_content',
  /**
   * BAL-724 — the source names a project but is too thin to scope, so the model asked ONE
   * follow-up question. Stored, and carries `follow_up` (NULL ⇒ the panel asks the fallback
   * question). ⚠ NOT a nothing-to-draft failure: the answer starts a second draft. Never written
   * for a case source or for a second draft (a row with a `follow_up_answer`).
   */
  'needs_detail',
  /** ⚠ DERIVED at read from `created_at`; never stored. */
  'timed_out',
  /** ⚠ DERIVED at read; never stored. Also the answer for a cross-tenant `parseId` (Gate 4). */
  'not_found',
  /** Everything the write site could not classify. */
  'unknown',
] as const;

/** @see PROJECT_BRIEF_FAILURE_REASONS */
export type ProjectBriefFailureReason = (typeof PROJECT_BRIEF_FAILURE_REASONS)[number];

/**
 * THE narrowing, for the one place a reason arrives as `unknown`: `failure_reason` is `text`
 * in Postgres (D3 — no pgEnum anywhere on this table), so a row written by an older deploy, or
 * repaired by hand, can hold a string outside this tuple.
 *
 * Returns `null` rather than throwing — every caller is a display surface that renders the
 * generic banner for an unrecognised reason. Cast-free by construction: `Array.prototype.find`
 * over the literal tuple returns the union.
 */
export function narrowToProjectBriefFailureReason(
  value: unknown
): ProjectBriefFailureReason | null {
  if (typeof value !== 'string') return null;
  return PROJECT_BRIEF_FAILURE_REASONS.find((candidate) => candidate === value) ?? null;
}

/**
 * The failures where the source itself has nothing to draft from, so a retry would give the same
 * answer. The banner, the panel's redraft control and the case-flow hook share this one list.
 */
export const NOTHING_TO_DRAFT_FAILURE_REASONS = [
  'no_case_history',
  'no_project_content',
] as const satisfies readonly ProjectBriefFailureReason[];

export function isNothingToDraftFailure(reason: ProjectBriefFailureReason | null): boolean {
  return NOTHING_TO_DRAFT_FAILURE_REASONS.some((candidate) => candidate === reason);
}

// ── The two persisted shapes ───────────────────────────────────────────────────────────

/**
 * One validated source document.
 *
 * ⚠⚠ `r2Key` IS SESSION-VALIDATED **BEFORE** IT IS WRITTEN (Ruling A / §12 Gate 1). The
 * web Server Action re-derives `project-documents/{session.companyId}/{session.userId}/` and
 * refuses any key outside it; only then does the array reach
 * `project_brief_parses.source_documents`. Nothing else may populate that column, which is why
 * the job payload is `{ parseId }` alone and no key ever crosses the wire.
 *
 * `contentType` is the closed set the uploader accepts. PDFs and images are read as native
 * document/image blocks; the text types (`text/plain`, `text/vtt`) are accepted too, and the
 * worker sends `text/vtt` to the model as `text/plain`.
 */
export interface ProjectBriefParseSourceDocument {
  readonly r2Key: string;
  readonly fileName: string;
  readonly contentType: ProjectDocumentContentType;
  readonly sizeBytes: number;
}

/**
 * The persisted parse result — what the panel writes into the draft.
 *
 * ⚠ `descriptionMarkdown` IS THE MODEL'S CONSTRAINED MARKDOWN SUBSET, NOT HTML (D4 / §12.9).
 * Model HTML is never trusted: the server converts this deterministically and the output
 * always passes through the existing `sanitizeProjectHtml` boundary before it reaches a client.
 *
 * ⚠ `tagIds` / `productIds` HOLD LIVE TAXONOMY IDS THE **SERVER** RESOLVED (D5, amended by
 * BAL-592). Every id comes from a Balo-owned row — never from model output — which matters
 * because submit REJECTS unknown ids rather than dropping them. The model emits slugs; a slug
 * that matches a live taxonomy row maps to that row's id. For PRODUCTS ONLY, a slug that missed
 * the taxonomy and a model-reported unmatched product label are each then used as a LOOKUP KEY:
 * an exact match of its `normalizeTaxonomyLabel` form against the active product names and
 * `product_aliases` in the same vertical yields that product's id. No fuzzy, substring or partial
 * matching; a key that resolves to nothing (or to more than one product) is not an id. Tags use
 * slugs alone.
 *
 * ⚠ `unmatched*Labels` ARE DERIVED SERVER-SIDE FROM TWO SOURCES (BAL-254 W4), in this order:
 * (1) the slugs that ACTUALLY failed to map, de-slugged into a short label, and (2) the model's
 * own "I saw this but could not match it" labels — for products, only those of either source
 * that the lookup above did NOT resolve. Source 1 is what makes a hallucinated or stale slug
 * visible instead of silently dropped; source 2 is what covers a concept the model recognised
 * without emitting any slug for it. Bounded to `MAX_UNMATCHED_LABELS` ×
 * `MAX_UNMATCHED_LABEL_LENGTH`, de-duplicated case-insensitively, and DISPLAY-ONLY — they reach
 * a human as inert React text and never enter the submitted request.
 */
export interface ProjectBriefParseResult {
  readonly title: string;
  readonly descriptionMarkdown: string;
  readonly tagIds: readonly string[];
  readonly productIds: readonly string[];
  readonly unmatchedTagLabels: readonly string[];
  readonly unmatchedProductLabels: readonly string[];
  /**
   * BAL-725 — the four checkable facts and the quick questions, for a client's own draft only.
   * Optional: a row saved before prompt v8 has none, and the poll reads it as the defaults.
   */
  readonly briefFacts?: ProjectBriefParseFacts;
}
