import { z } from 'zod';
import {
  MAX_BRIEF_DESCRIPTION_HTML_LENGTH,
  MAX_PARSE_DOCUMENT_BYTES,
  PROJECT_DOCUMENT_CONTENT_TYPES,
  type ProjectDocumentContentType,
} from '@balo/shared/project-requests';

import { projectBriefFactsSchema } from '../brief-facts-schema';

/**
 * Canonical project-request contract.
 *
 * This is the file BAL-254 imports — it is the single source of truth for the
 * drawer payload. Discriminated union on `sendTo`:
 *  - `direct` — routed to a specific expert; `expertProfileId` is REQUIRED.
 *  - `match`  — unrouted brief for ops to match; `expertProfileId` is OMITTED.
 *
 * `description` carries RAW HTML from the editor. The length bound here is a DoS
 * guard, not the UX limit — the server sanitises it (the security boundary) in
 * `submit-project-request.ts` before persist. Tags/products are UUIDs; documents
 * are confirmed R2 refs. Tags/products/documents are all OPTIONAL — only `title`
 * and `description` gate submit.
 */

/**
 * Content types accepted for project documents. ⚠ RE-EXPORTED, NOT RESTATED — the storage
 * allow-list, the draft reader and the worker's source-document type all derive from the one
 * definition in `@balo/shared/project-requests`.
 */
export { PROJECT_DOCUMENT_CONTENT_TYPES };

/**
 * Content types a case file may be copied into a project's documents as: the four binary types,
 * not text. Copying a case file into a project runs through a path this list was never widened
 * for, so a text case file shows as an unsupported type in the case-file picker even though the
 * same file can be uploaded directly.
 */
export const CASE_FILE_COPY_CONTENT_TYPES = [
  'application/pdf',
  'image/png',
  'image/jpeg',
  'image/webp',
] as const satisfies readonly ProjectDocumentContentType[];

/**
 * Max document size in bytes. ⚠ RE-EXPORTED, NOT RESTATED (BAL-254 W3) — the worker enforces
 * the same cap against R2's own `ContentLength`, and `apps/api` cannot import from `apps/web`,
 * so the number lives in `@balo/shared/project-requests`.
 */
export const MAX_DOCUMENT_BYTES = MAX_PARSE_DOCUMENT_BYTES;

/** Max number of documents per request. */
export const MAX_DOCUMENTS = 4;

export const documentRefSchema = z.object({
  r2Key: z.string().min(1),
  fileName: z.string().trim().min(1).max(255),
  contentType: z.enum(PROJECT_DOCUMENT_CONTENT_TYPES),
  sizeBytes: z.number().int().positive().max(MAX_DOCUMENT_BYTES),
});

export type ProjectDocumentRef = z.infer<typeof documentRefSchema>;

/** Max length of the free-text timeline (a short phrase, e.g. "end of Q3"). */
export const MAX_TIMELINE_LENGTH = 120;

const baseProjectRequestFields = {
  title: z.string().trim().min(3, 'Give your project a title').max(120),
  // Raw HTML from the editor. Bounded generously; sanitised server-side before persist.
  description: z
    .string()
    .trim()
    .min(1, 'Add a few words about what you need')
    .max(MAX_BRIEF_DESCRIPTION_HTML_LENGTH),
  tagIds: z.array(z.string().uuid()).max(19).default([]),
  productIds: z.array(z.string().uuid()).max(50).default([]),
  documents: z.array(documentRefSchema).max(MAX_DOCUMENTS).default([]),
  source: z.enum(['manual', 'ai', 'quickstart']).default('manual'),
  // BAL-589 — present when this request converts a case. Re-authorized server-side
  // against the session (never trusted at face value) before it reaches the repository.
  sourceCaseId: z.uuid().optional(),
  // Optional budget range in integer minor units (cents), fixed to AUD in the
  // action. Both nullable — either side may be omitted for a one-sided budget.
  budgetMinCents: z.number().int().nonnegative().nullable().default(null),
  budgetMaxCents: z.number().int().nonnegative().nullable().default(null),
  // Optional free-text timeline (empty string → null). Genuinely unstructured.
  timeline: z
    .string()
    .trim()
    .max(MAX_TIMELINE_LENGTH)
    .nullable()
    .default(null)
    .transform((v) => (v === null || v.length === 0 ? null : v)),
  // BAL-725 — which facts the client confirmed or left as Balo's guess. Only the AI
  // refine flow sends it; the schema refuses unknown keys/values and a bad basis.
  briefFacts: projectBriefFactsSchema.nullable().default(null),
};

/**
 * When both budget amounts are present, max must be ≥ min (the range is
 * coherent). Either side may be null (one-sided/empty budget). Shared by both
 * union branches.
 */
function refineBudgetRange(
  data: { budgetMinCents: number | null; budgetMaxCents: number | null },
  ctx: z.RefinementCtx
): void {
  const { budgetMinCents, budgetMaxCents } = data;
  if (budgetMinCents !== null && budgetMaxCents !== null && budgetMaxCents < budgetMinCents) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: 'Max budget must be at least the minimum.',
      path: ['budgetMaxCents'],
    });
  }
}

/**
 * A `deadline` fact only records the basis of the date; the date itself is the `timeline`
 * text, so a deadline fact with no timeline has nothing to describe.
 */
function refineDeadlineNeedsTimeline(
  data: { briefFacts: { deadline?: unknown } | null; timeline: string | null },
  ctx: z.RefinementCtx
): void {
  if (data.briefFacts?.deadline !== undefined && data.timeline === null) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: 'A deadline needs a timeline.',
      path: ['timeline'],
    });
  }
}

/**
 * Brief facts belong to the client's own AI draft only: a manual, quickstart or case-conversion
 * submit carries none, so one that arrives is refused rather than stored.
 */
function refineFactsOnlyOnAiDraft(
  data: { briefFacts: unknown; source: 'manual' | 'ai' | 'quickstart'; sourceCaseId?: string },
  ctx: z.RefinementCtx
): void {
  if (data.briefFacts !== null && (data.source !== 'ai' || data.sourceCaseId !== undefined)) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: 'Brief facts only come with an AI-drafted request.',
      path: ['briefFacts'],
    });
  }
}

export const projectRequestInputSchema = z
  .discriminatedUnion('sendTo', [
    z.object({
      sendTo: z.literal('direct'),
      expertProfileId: z.string().uuid(),
      ...baseProjectRequestFields,
    }),
    z.object({
      sendTo: z.literal('match'),
      // expertProfileId intentionally omitted in match mode
      ...baseProjectRequestFields,
    }),
  ])
  .superRefine(refineBudgetRange)
  .superRefine(refineDeadlineNeedsTimeline)
  .superRefine(refineFactsOnlyOnAiDraft);

export type ProjectRequestInput = z.infer<typeof projectRequestInputSchema>;
