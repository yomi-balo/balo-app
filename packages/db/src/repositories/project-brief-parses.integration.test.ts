import { describe, it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import { eq, inArray } from 'drizzle-orm';
import type {
  ProjectBriefFollowUp,
  ProjectBriefParseResult,
  ProjectBriefParseSourceDocument,
} from '@balo/shared/project-requests';
import { db } from '../client';
import { engagements, projectBriefParses } from '../schema';
import type { Company, User } from '../schema';
import { caseEngagementFactory, companyFactory, userFactory } from '../test/factories';
import { expectConstraintViolation } from '../test/helpers/expect-check-violation';
import {
  projectBriefParsesRepository,
  toProjectBriefParseState,
  type CreateProjectBriefParseInput,
  type ProjectBriefParseAudit,
  type ProjectBriefParseUsage,
} from './project-brief-parses';

/**
 * BAL-254 — `project_brief_parses`, the AI brief parse's async handoff row.
 *
 * Four things this suite exists to hold, beyond the usual happy paths:
 *
 *  1. **§12 GATE 4 — a cross-tenant `parseId` is a NOT-FOUND.** `findForOwner` carries BOTH
 *     `company_id` and `requested_by_user_id` in its WHERE, so the poll action cannot
 *     distinguish "not yours" from "does not exist". This is the assertion the security review
 *     comes here for, and it is exercised for a wrong company AND for a wrong user, because a
 *     lookup that dropped either term would still pass the other's test.
 *  2. **TERMINAL IS TERMINAL.** Both `mark*` are CAS-guarded on `completed_at IS NULL`. BullMQ
 *     delivers at least once, so the second delivery is an ordinary event — it must return
 *     `undefined` and leave the row byte-identical, not overwrite a result the client may
 *     already have written into their draft.
 *  3. **BOTH CHECKS REALLY REJECT.** `single_outcome` and `completion_carries_an_outcome` are
 *     what make "no `status` column" (D3) a safe design rather than a convention. A violation
 *     is a runtime 23514 — invisible to `tsc`, and invisible to any mocked unit test.
 *  4. **`source_documents` jsonb round-trips intact.** It is the security-relevant column: the
 *     worker reads the R2 keys from it and from nowhere else.
 *
 * ⚠ EACH CHECK PROBE RUNS IN ITS OWN `it()` **AND** ITS OWN SAVEPOINT (via
 * `expectConstraintViolation`). The harness holds every test inside one outer transaction and a
 * failed statement ABORTS it — every later statement would then answer `25P02 current
 * transaction is aborted` instead of the code under test (memory
 * `reference_caught_23505_aborts_test_transaction`, which applies identically to 23514).
 *
 * ⚠ CONCURRENCY IS NOT EXPRESSIBLE HERE. The harness runs one transaction on a `max:1` pool
 * (memory `reference_db_integration_harness_no_concurrency`), so the CAS is proven by
 * SEQUENTIAL redelivery — which is the shape BullMQ actually produces — and not by two
 * simultaneous writers.
 */

const AUDIT: ProjectBriefParseAudit = {
  modelId: 'claude-opus-5',
  modelVersion: '20260101',
  promptId: 'project-brief-extract',
  promptVersion: 'v1',
};

const USAGE: ProjectBriefParseUsage = { inputTokens: 12_345, outputTokens: 678 };

/**
 * ⚠ NO DATES ANYWHERE IN THIS SHAPE, AND IT MUST STAY THAT WAY — memory
 * `reference_jsonb_date_type_lie`: a `Date` written into jsonb reads back as an ISO string
 * while still typed `Date`, so a round-trip assertion on it would pass while lying.
 */
function sourceDocuments(): ProjectBriefParseSourceDocument[] {
  return [
    {
      r2Key: `project-documents/${randomUUID()}/${randomUUID()}/${randomUUID()}`,
      fileName: 'rfp.pdf',
      contentType: 'application/pdf',
      sizeBytes: 482_113,
    },
    {
      r2Key: `project-documents/${randomUUID()}/${randomUUID()}/${randomUUID()}`,
      fileName: 'architecture.png',
      contentType: 'image/png',
      sizeBytes: 91_204,
    },
  ];
}

type RequesterSource = Omit<
  Extract<CreateProjectBriefParseInput, { source: 'requester' }>,
  'companyId' | 'requestedByUserId'
>;

/** The requester arm of `create` with documents only — the pre-BAL-724 shape. */
function documentsSource(
  documents: readonly ProjectBriefParseSourceDocument[] = sourceDocuments()
): RequesterSource {
  return { source: 'requester', sourceDocuments: documents, sourceText: null, followUp: null };
}

const FOLLOW_UP: ProjectBriefFollowUp = {
  topic: 'current_tools',
  question: 'What do you use to track customers today?',
  options: ['Spreadsheets', 'Another CRM'],
  allowMultiple: true,
};

function parseResult(overrides: Partial<ProjectBriefParseResult> = {}): ProjectBriefParseResult {
  return {
    title: 'Migrate Sales Cloud reporting to CRM Analytics',
    descriptionMarkdown: '## Context\n\nNorthwind runs 40 legacy reports.\n\n- Consolidate\n',
    tagIds: [randomUUID()],
    productIds: [randomUUID()],
    unmatchedTagLabels: ['Revenue Cloud Advanced'],
    unmatchedProductLabels: [],
    ...overrides,
  };
}

/** One requester with their company — the pair every ownership-scoped read is keyed on. */
async function seedOwner(): Promise<{ user: User; company: Company }> {
  const [user, company] = await Promise.all([userFactory(), companyFactory()]);
  return { user, company };
}

async function seedPendingParse(): Promise<{
  user: User;
  company: Company;
  parseId: string;
}> {
  const { user, company } = await seedOwner();
  const row = await projectBriefParsesRepository.create({
    companyId: company.id,
    requestedByUserId: user.id,
    ...documentsSource(),
  });
  return { user, company, parseId: row.id };
}

describe('projectBriefParsesRepository.create / findById', () => {
  it('opens a PENDING row — three NULL facts, no status column (D3)', async () => {
    const { user, company } = await seedOwner();

    const created = await projectBriefParsesRepository.create({
      companyId: company.id,
      requestedByUserId: user.id,
      ...documentsSource(),
    });

    expect(created.completedAt).toBeNull();
    expect(created.result).toBeNull();
    expect(created.failureReason).toBeNull();
    expect(created.deletedAt).toBeNull();
    expect(created.companyId).toBe(company.id);
    expect(created.requestedByUserId).toBe(user.id);
    expect(toProjectBriefParseState(created)).toEqual({ state: 'pending', row: created });
  });

  it('round-trips source_documents jsonb intact — the keys the worker reads', async () => {
    const { user, company } = await seedOwner();
    const documents = sourceDocuments();

    const created = await projectBriefParsesRepository.create({
      companyId: company.id,
      requestedByUserId: user.id,
      ...documentsSource(documents),
    });
    const read = await projectBriefParsesRepository.findById(created.id);

    expect(read?.sourceDocuments).toEqual(documents);
    expect(read?.sourceText).toBeNull();
    expect(read?.parentParseId).toBeNull();
    expect(read?.followUpAnswer).toBeNull();
    expect(read?.followUp).toBeNull();
  });

  it('findById returns undefined for an unknown id', async () => {
    expect(await projectBriefParsesRepository.findById(randomUUID())).toBeUndefined();
  });
});

describe('projectBriefParsesRepository.create — requester source (BAL-724)', () => {
  it('opens a text-only row with EMPTY source_documents and no follow-up', async () => {
    const { user, company } = await seedOwner();

    const created = await projectBriefParsesRepository.create({
      companyId: company.id,
      requestedByUserId: user.id,
      source: 'requester',
      sourceDocuments: [],
      sourceText: 'We need Salesforce set up for a 12-person sales team.',
      followUp: null,
    });
    const read = await projectBriefParsesRepository.findById(created.id);

    expect(read?.sourceDocuments).toEqual([]);
    expect(read?.sourceText).toBe('We need Salesforce set up for a 12-person sales team.');
    expect(read?.sourceEngagementId).toBeNull();
    expect(read?.parentParseId).toBeNull();
    expect(read?.followUpAnswer).toBeNull();
    expect(read === undefined ? undefined : toProjectBriefParseState(read).state).toBe('pending');
  });

  it('writes typed text AND documents into one row', async () => {
    const { user, company } = await seedOwner();
    const documents = sourceDocuments();

    const created = await projectBriefParsesRepository.create({
      companyId: company.id,
      requestedByUserId: user.id,
      source: 'requester',
      sourceDocuments: documents,
      sourceText: 'The attached RFP, plus a phone-support line.',
      followUp: null,
    });

    expect(created.sourceDocuments).toEqual(documents);
    expect(created.sourceText).toBe('The attached RFP, plus a phone-support line.');
  });

  it('a second draft records its parent and the answer', async () => {
    const { user, company, parseId: parentParseId } = await seedPendingParse();
    await projectBriefParsesRepository.markFailed({
      parseId: parentParseId,
      failureReason: 'needs_detail',
      followUp: FOLLOW_UP,
    });

    const child = await projectBriefParsesRepository.create({
      companyId: company.id,
      requestedByUserId: user.id,
      source: 'requester',
      sourceDocuments: [],
      sourceText: 'A CRM for our sales team.',
      followUp: { parentParseId, answer: 'Spreadsheets; about 2,000 contacts' },
    });
    const read = await projectBriefParsesRepository.findById(child.id);

    expect(read?.parentParseId).toBe(parentParseId);
    expect(read?.followUpAnswer).toBe('Spreadsheets; about 2,000 contacts');
    expect(read?.followUp).toBeNull();
  });

  /** An answer the client skipped (Edit, then Draft) is still a second draft — `''`, not NULL. */
  it("keeps an EMPTY answer as '' so the row still reads as a second draft", async () => {
    const { user, company, parseId: parentParseId } = await seedPendingParse();

    const child = await projectBriefParsesRepository.create({
      companyId: company.id,
      requestedByUserId: user.id,
      source: 'requester',
      sourceDocuments: [],
      sourceText: 'A CRM for our sales team, about 12 people.',
      followUp: { parentParseId, answer: '' },
    });

    expect(child.followUpAnswer).toBe('');
    expect(child.parentParseId).toBe(parentParseId);
  });

  it("stores '' with no parent for a draft that never asks", async () => {
    const { user, company } = await seedOwner();

    const row = await projectBriefParsesRepository.create({
      companyId: company.id,
      requestedByUserId: user.id,
      source: 'requester',
      sourceDocuments: sourceDocuments(),
      sourceText: null,
      followUp: { parentParseId: null, answer: '' },
    });
    const read = await projectBriefParsesRepository.findById(row.id);

    expect(read?.parentParseId).toBeNull();
    expect(read?.followUpAnswer).toBe('');
  });

  it('rejects an unknown parent_parse_id (FK)', async () => {
    const { user, company } = await seedOwner();

    await expectConstraintViolation(
      '23503',
      (tx) =>
        tx.insert(projectBriefParses).values({
          companyId: company.id,
          requestedByUserId: user.id,
          sourceDocuments: [],
          sourceText: 'A CRM for our sales team.',
          parentParseId: randomUUID(),
          followUpAnswer: 'Spreadsheets',
        }),
      'project_brief_parses_parent_parse_fk'
    );
  });

  /** Retention can remove the parent first; the second draft survives with its link cleared. */
  it('hard-deleting the parent sets the child parent_parse_id to NULL and keeps the answer', async () => {
    const { user, company, parseId: parentParseId } = await seedPendingParse();
    const child = await projectBriefParsesRepository.create({
      companyId: company.id,
      requestedByUserId: user.id,
      source: 'requester',
      sourceDocuments: [],
      sourceText: 'A CRM for our sales team.',
      followUp: { parentParseId, answer: 'Spreadsheets' },
    });

    await db.delete(projectBriefParses).where(eq(projectBriefParses.id, parentParseId));

    const read = await projectBriefParsesRepository.findById(child.id);
    expect(read?.parentParseId).toBeNull();
    expect(read?.followUpAnswer).toBe('Spreadsheets');
  });
});

describe('projectBriefParsesRepository.create — case source', () => {
  it('writes source_engagement_id and an EMPTY source_documents for a case source', async () => {
    const { user, company } = await seedOwner();
    const { engagement } = await caseEngagementFactory({ companyId: company.id });

    const created = await projectBriefParsesRepository.create({
      companyId: company.id,
      requestedByUserId: user.id,
      source: 'case',
      sourceEngagementId: engagement.id,
    });
    const read = await projectBriefParsesRepository.findById(created.id);

    expect(read?.sourceEngagementId).toBe(engagement.id);
    expect(read?.sourceDocuments).toEqual([]);
    expect(read?.sourceText).toBeNull();
    expect(read?.parentParseId).toBeNull();
    expect(read?.followUpAnswer).toBeNull();
    expect(read === undefined ? undefined : toProjectBriefParseState(read).state).toBe('pending');
  });

  it('leaves source_engagement_id NULL for a requester source', async () => {
    const { parseId } = await seedPendingParse();

    const read = await projectBriefParsesRepository.findById(parseId);

    expect(read?.sourceEngagementId).toBeNull();
    expect(read?.sourceDocuments).toHaveLength(2);
  });

  it('cascades the parse away when its case is hard-deleted', async () => {
    const { user, company } = await seedOwner();
    const { engagement } = await caseEngagementFactory({ companyId: company.id });
    const created = await projectBriefParsesRepository.create({
      companyId: company.id,
      requestedByUserId: user.id,
      source: 'case',
      sourceEngagementId: engagement.id,
    });

    await db.delete(engagements).where(eq(engagements.id, engagement.id));

    const rows = await db
      .select({ id: projectBriefParses.id })
      .from(projectBriefParses)
      .where(eq(projectBriefParses.id, created.id));
    expect(rows).toHaveLength(0);
  });

  it('rejects an unknown source_engagement_id (FK)', async () => {
    const { user, company } = await seedOwner();

    await expectConstraintViolation(
      '23503',
      (tx) =>
        tx.insert(projectBriefParses).values({
          companyId: company.id,
          requestedByUserId: user.id,
          sourceDocuments: [],
          sourceEngagementId: randomUUID(),
        }),
      'project_brief_parses_source_case_fk'
    );
  });
});

describe('projectBriefParsesRepository.findForOwner — §12 GATE 4', () => {
  it('returns the row for the owning (company, user) pair', async () => {
    const { user, company, parseId } = await seedPendingParse();

    const found = await projectBriefParsesRepository.findForOwner({
      parseId,
      companyId: company.id,
      requestedByUserId: user.id,
    });

    expect(found?.id).toBe(parseId);
  });

  /**
   * ⚠⚠ THE CROSS-TENANT ASSERTION. A real `parseId` presented with somebody else's company is
   * NOT FOUND — not a 403, not a row: the caller has no way to learn the id exists.
   */
  it('returns undefined for a DIFFERENT companyId (cross-tenant is not-found)', async () => {
    const { user, parseId } = await seedPendingParse();
    const otherCompany = await companyFactory();

    expect(
      await projectBriefParsesRepository.findForOwner({
        parseId,
        companyId: otherCompany.id,
        requestedByUserId: user.id,
      })
    ).toBeUndefined();
  });

  /** The other half: a colleague inside the SAME company still cannot read your parse. */
  it('returns undefined for a DIFFERENT requestedByUserId', async () => {
    const { company, parseId } = await seedPendingParse();
    const colleague = await userFactory();

    expect(
      await projectBriefParsesRepository.findForOwner({
        parseId,
        companyId: company.id,
        requestedByUserId: colleague.id,
      })
    ).toBeUndefined();
  });
});

describe('projectBriefParsesRepository.findForRequester — §12 GATE 5', () => {
  it('returns the row for the requester', async () => {
    const { user, parseId } = await seedPendingParse();

    const found = await projectBriefParsesRepository.findForRequester({
      parseId,
      requestedByUserId: user.id,
    });

    expect(found?.id).toBe(parseId);
  });

  it('returns undefined for any other user — the API route has no companyId to fall back on', async () => {
    const { parseId } = await seedPendingParse();
    const stranger = await userFactory();

    expect(
      await projectBriefParsesRepository.findForRequester({
        parseId,
        requestedByUserId: stranger.id,
      })
    ).toBeUndefined();
  });
});

describe('projectBriefParsesRepository.markSucceeded', () => {
  it('stamps completed_at, the result and the audit/usage columns', async () => {
    const { parseId } = await seedPendingParse();
    const result = parseResult();

    const updated = await projectBriefParsesRepository.markSucceeded({
      parseId,
      result,
      audit: AUDIT,
      usage: USAGE,
    });

    expect(updated?.completedAt).toBeInstanceOf(Date);
    expect(updated?.result).toEqual(result);
    expect(updated?.failureReason).toBeNull();
    expect(updated?.modelId).toBe(AUDIT.modelId);
    expect(updated?.modelVersion).toBe(AUDIT.modelVersion);
    expect(updated?.promptId).toBe(AUDIT.promptId);
    expect(updated?.promptVersion).toBe(AUDIT.promptVersion);
    expect(updated?.inputTokens).toBe(USAGE.inputTokens);
    expect(updated?.outputTokens).toBe(USAGE.outputTokens);
    expect(updated === undefined ? null : toProjectBriefParseState(updated)).toEqual({
      state: 'succeeded',
      row: updated,
      result,
    });
  });

  /** ⚠ THE CAS. A redelivered job must not overwrite the answer the client is already reading. */
  it('a SECOND call returns undefined and does not mutate the row', async () => {
    const { parseId } = await seedPendingParse();
    const first = parseResult({ title: 'The first answer' });

    const won = await projectBriefParsesRepository.markSucceeded({
      parseId,
      result: first,
      audit: AUDIT,
      usage: USAGE,
    });
    const lost = await projectBriefParsesRepository.markSucceeded({
      parseId,
      result: parseResult({ title: 'A LATER, DIFFERENT answer' }),
      audit: { ...AUDIT, modelId: 'claude-sonnet-5' },
      usage: { inputTokens: 1, outputTokens: 1 },
    });

    expect(lost).toBeUndefined();

    const after = await projectBriefParsesRepository.findById(parseId);
    expect(after?.result).toEqual(first);
    expect(after?.modelId).toBe(AUDIT.modelId);
    expect(after?.inputTokens).toBe(USAGE.inputTokens);
    expect(after?.completedAt).toEqual(won?.completedAt);
  });

  it('returns undefined for an unknown id', async () => {
    expect(
      await projectBriefParsesRepository.markSucceeded({
        parseId: randomUUID(),
        result: parseResult(),
        audit: AUDIT,
        usage: USAGE,
      })
    ).toBeUndefined();
  });
});

describe('projectBriefParsesRepository.markFailed', () => {
  it('stamps completed_at and a FIXED failure literal, with no audit when the model was never reached', async () => {
    const { parseId } = await seedPendingParse();

    const updated = await projectBriefParsesRepository.markFailed({
      parseId,
      failureReason: 'enqueue_failed',
    });

    expect(updated?.completedAt).toBeInstanceOf(Date);
    expect(updated?.failureReason).toBe('enqueue_failed');
    expect(updated?.result).toBeNull();
    expect(updated?.modelId).toBeNull();
    expect(updated?.inputTokens).toBeNull();
    expect(updated === undefined ? null : toProjectBriefParseState(updated)).toEqual({
      state: 'failed',
      row: updated,
      failureReason: 'enqueue_failed',
    });
  });

  it('records audit + usage when the model WAS reached (a truncated answer still cost tokens)', async () => {
    const { parseId } = await seedPendingParse();

    const updated = await projectBriefParsesRepository.markFailed({
      parseId,
      failureReason: 'truncated',
      audit: AUDIT,
      usage: USAGE,
    });

    expect(updated?.failureReason).toBe('truncated');
    expect(updated?.modelId).toBe(AUDIT.modelId);
    expect(updated?.outputTokens).toBe(USAGE.outputTokens);
    expect(updated?.followUp).toBeNull();
  });

  it('persists the follow-up question with a needs_detail failure (BAL-724)', async () => {
    const { parseId } = await seedPendingParse();

    await projectBriefParsesRepository.markFailed({
      parseId,
      failureReason: 'needs_detail',
      followUp: FOLLOW_UP,
      audit: AUDIT,
      usage: USAGE,
    });

    const read = await projectBriefParsesRepository.findById(parseId);
    expect(read?.failureReason).toBe('needs_detail');
    expect(read?.followUp).toEqual(FOLLOW_UP);
    expect(read?.result).toBeNull();
    expect(read === undefined ? undefined : toProjectBriefParseState(read).state).toBe('failed');
  });

  /** A question that failed the narrowing is stored as NULL — the panel then asks the fallback. */
  it('stores follow_up NULL for a needs_detail failure with no valid question', async () => {
    const { parseId } = await seedPendingParse();

    const updated = await projectBriefParsesRepository.markFailed({
      parseId,
      failureReason: 'needs_detail',
      followUp: null,
    });

    expect(updated?.failureReason).toBe('needs_detail');
    expect(updated?.followUp).toBeNull();
  });

  /** Terminal is terminal in BOTH directions: a late failure cannot un-succeed a parse. */
  it('after markSucceeded returns undefined and leaves the success standing', async () => {
    const { parseId } = await seedPendingParse();
    const result = parseResult();
    await projectBriefParsesRepository.markSucceeded({
      parseId,
      result,
      audit: AUDIT,
      usage: USAGE,
    });

    expect(
      await projectBriefParsesRepository.markFailed({ parseId, failureReason: 'unknown' })
    ).toBeUndefined();

    const after = await projectBriefParsesRepository.findById(parseId);
    expect(after?.result).toEqual(result);
    expect(after?.failureReason).toBeNull();
  });
});

describe('projectBriefParsesRepository.countCreatedSince', () => {
  it('counts only THIS user, only inside the window, only live rows', async () => {
    const { user, company } = await seedOwner();
    const otherUser = await userFactory();
    const oneHourAgo = new Date(Date.now() - 60 * 60 * 1000);

    const first = await projectBriefParsesRepository.create({
      companyId: company.id,
      requestedByUserId: user.id,
      ...documentsSource(),
    });
    await projectBriefParsesRepository.create({
      companyId: company.id,
      requestedByUserId: user.id,
      ...documentsSource(),
    });
    // Another user's parse, in the same company — must not count toward this user's budget.
    await projectBriefParsesRepository.create({
      companyId: company.id,
      requestedByUserId: otherUser.id,
      ...documentsSource(),
    });
    // This user's parse from BEFORE the window. `created_at` is set explicitly because the
    // column defaults to the TRANSACTION timestamp, which every row in this test shares.
    await db.insert(projectBriefParses).values({
      companyId: company.id,
      requestedByUserId: user.id,
      sourceDocuments: sourceDocuments(),
      createdAt: new Date(Date.now() - 3 * 60 * 60 * 1000),
    });

    expect(
      await projectBriefParsesRepository.countCreatedSince({
        requestedByUserId: user.id,
        since: oneHourAgo,
      })
    ).toBe(2);

    await db
      .update(projectBriefParses)
      .set({ deletedAt: new Date() })
      .where(eq(projectBriefParses.id, first.id));

    expect(
      await projectBriefParsesRepository.countCreatedSince({
        requestedByUserId: user.id,
        since: oneHourAgo,
      })
    ).toBe(1);
  });

  it('returns 0 for a user with no parses', async () => {
    const stranger = await userFactory();

    expect(
      await projectBriefParsesRepository.countCreatedSince({
        requestedByUserId: stranger.id,
        since: new Date(Date.now() - 60 * 60 * 1000),
      })
    ).toBe(0);
  });
});

describe('soft delete', () => {
  it('hides the row from every read, and from the CAS writes', async () => {
    const { user, company, parseId } = await seedPendingParse();
    await db
      .update(projectBriefParses)
      .set({ deletedAt: new Date() })
      .where(eq(projectBriefParses.id, parseId));

    expect(await projectBriefParsesRepository.findById(parseId)).toBeUndefined();
    expect(
      await projectBriefParsesRepository.findForOwner({
        parseId,
        companyId: company.id,
        requestedByUserId: user.id,
      })
    ).toBeUndefined();
    expect(
      await projectBriefParsesRepository.findForRequester({ parseId, requestedByUserId: user.id })
    ).toBeUndefined();
    expect(
      await projectBriefParsesRepository.markSucceeded({
        parseId,
        result: parseResult(),
        audit: AUDIT,
        usage: USAGE,
      })
    ).toBeUndefined();
    expect(
      await projectBriefParsesRepository.markFailed({ parseId, failureReason: 'unknown' })
    ).toBeUndefined();
  });
});

describe('project_brief_parses CHECK constraints', () => {
  /**
   * ⚠ EACH PROBE RUNS IN ITS OWN `it()` AND ITS OWN SAVEPOINT. A raw failed statement on the
   * outer per-test transaction would abort it, and every later statement would answer 25P02
   * instead of the 23514 under test.
   */
  it('rejects a row that is BOTH succeeded and failed (single_outcome)', async () => {
    const { user, company } = await seedOwner();

    await expectConstraintViolation('23514', (tx) =>
      tx.insert(projectBriefParses).values({
        companyId: company.id,
        requestedByUserId: user.id,
        sourceDocuments: sourceDocuments(),
        result: parseResult(),
        failureReason: 'unknown',
        completedAt: new Date(),
      })
    );
  });

  it('rejects completion with NO outcome (completion_carries_an_outcome)', async () => {
    const { parseId } = await seedPendingParse();

    await expectConstraintViolation('23514', (tx) =>
      tx
        .update(projectBriefParses)
        .set({ completedAt: new Date() })
        .where(eq(projectBriefParses.id, parseId))
    );
  });

  /** The other direction of the ⇔: an outcome with no `completed_at` is equally impossible. */
  it('rejects an outcome with NO completion (completion_carries_an_outcome)', async () => {
    const { parseId } = await seedPendingParse();

    await expectConstraintViolation('23514', (tx) =>
      tx
        .update(projectBriefParses)
        .set({ failureReason: 'unreadable' })
        .where(eq(projectBriefParses.id, parseId))
    );
  });
});

/**
 * AC10 — `project_brief_parses_requester_or_case_source`: the requester's own input (documents,
 * typed text, or both) XOR a case. Raw inserts, so the typed `create` arms cannot hide a shape.
 */
describe('project_brief_parses_requester_or_case_source CHECK (BAL-724)', () => {
  const TEXT = 'We need Salesforce set up for a 12-person sales team.';

  it('rejects a row with BOTH documents and a case', async () => {
    const { user, company } = await seedOwner();
    const { engagement } = await caseEngagementFactory({ companyId: company.id });

    await expectConstraintViolation(
      '23514',
      (tx) =>
        tx.insert(projectBriefParses).values({
          companyId: company.id,
          requestedByUserId: user.id,
          sourceDocuments: sourceDocuments(),
          sourceEngagementId: engagement.id,
        }),
      'project_brief_parses_requester_or_case_source'
    );
  });

  it('rejects a row with typed text AND a case', async () => {
    const { user, company } = await seedOwner();
    const { engagement } = await caseEngagementFactory({ companyId: company.id });

    await expectConstraintViolation(
      '23514',
      (tx) =>
        tx.insert(projectBriefParses).values({
          companyId: company.id,
          requestedByUserId: user.id,
          sourceDocuments: [],
          sourceText: TEXT,
          sourceEngagementId: engagement.id,
        }),
      'project_brief_parses_requester_or_case_source'
    );
  });

  it('rejects a row with NO source — no documents, no text, no case', async () => {
    const { user, company } = await seedOwner();

    await expectConstraintViolation(
      '23514',
      (tx) =>
        tx.insert(projectBriefParses).values({
          companyId: company.id,
          requestedByUserId: user.id,
          sourceDocuments: [],
        }),
      'project_brief_parses_requester_or_case_source'
    );
  });

  it('accepts text only, text with documents, documents only, and a case only', async () => {
    const { user, company } = await seedOwner();
    const { engagement } = await caseEngagementFactory({ companyId: company.id });
    const owner = { companyId: company.id, requestedByUserId: user.id };

    const rows = await db
      .insert(projectBriefParses)
      .values([
        { ...owner, sourceDocuments: [], sourceText: TEXT },
        { ...owner, sourceDocuments: sourceDocuments(), sourceText: TEXT },
        { ...owner, sourceDocuments: sourceDocuments() },
        { ...owner, sourceDocuments: [], sourceEngagementId: engagement.id },
      ])
      .returning({ id: projectBriefParses.id });

    expect(rows).toHaveLength(4);
  });
});

describe('projectBriefParsesRepository.hardDeleteCreatedBefore (BAL-709)', () => {
  it('hard-deletes rows older than the cutoff (pending and soft-deleted), keeps newer ones', async () => {
    const { user, company } = await seedOwner();
    const cutoff = new Date('2026-06-01T00:00:00.000Z');
    // `created_at` is explicit because the column defaults to the TRANSACTION timestamp, which
    // every row in this test would otherwise share.
    const insertAt = async (createdAt: Date, deletedAt: Date | null = null): Promise<string> => {
      const [row] = await db
        .insert(projectBriefParses)
        .values({
          companyId: company.id,
          requestedByUserId: user.id,
          sourceDocuments: sourceDocuments(),
          createdAt,
          deletedAt,
        })
        .returning({ id: projectBriefParses.id });
      if (row === undefined) throw new Error('parse insert failed');
      return row.id;
    };
    const oldPending = await insertAt(new Date(cutoff.getTime() - 1000));
    const oldSoftDeleted = await insertAt(new Date(cutoff.getTime() - 1000), new Date());
    const recent = await insertAt(new Date(cutoff.getTime() + 1000));

    const deleted = await projectBriefParsesRepository.hardDeleteCreatedBefore(cutoff);

    expect(deleted).toBe(2);
    const remaining = await db
      .select({ id: projectBriefParses.id })
      .from(projectBriefParses)
      .where(inArray(projectBriefParses.id, [oldPending, oldSoftDeleted, recent]));
    expect(remaining.map((r) => r.id)).toEqual([recent]);
  });

  it('returns 0 when nothing is older than the cutoff', async () => {
    expect(
      await projectBriefParsesRepository.hardDeleteCreatedBefore(new Date('2000-01-01T00:00:00Z'))
    ).toBe(0);
  });
});
