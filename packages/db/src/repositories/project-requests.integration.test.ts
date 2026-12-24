import { describe, it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import { and, eq, isNull, sql } from 'drizzle-orm';
import { db } from '../client';
import {
  billingEntities,
  companies,
  companyBillingDetails,
  companyMembers,
  categories,
  products,
  projectRequests,
  projectRequestTags,
  projectRequestProducts,
  projectRequestDocuments,
  expressionsOfInterest,
  proposals,
  conversationContexts,
  conversationMessages,
  requestExpertRelationships,
  auditEvents,
  engagements,
  taxRules,
  users,
  type NewProjectRequest,
  type ProjectRequest,
} from '../schema';
import {
  caseEngagementFactory,
  companyFactory,
  userFactory,
  expertDraftFactory,
  projectRequestFactory,
  projectTagFactory,
  requestExpertRelationshipFactory,
} from '../test/factories';
import { expectCheckViolation } from '../test/helpers/expect-check-violation';
import { referenceDataRepository } from './reference-data';
import { projectBriefParsesRepository } from './project-brief-parses';
import {
  projectRequestsRepository,
  OPEN_REQUEST_STATUSES,
  InvalidStatusTransitionError,
  InvalidKickoffStateError,
  UpfrontInvoiceBeforeBillingError,
  UpfrontInvoiceBeforeTaxLockError,
  TaxAlreadyLockedError,
  TaxLockBeforeBillingError,
  DIRECT_REQUEST_EOI_MESSAGE,
} from './project-requests';

/**
 * Seeds a creator user + their personal company (owner membership) + a target
 * expert draft, returning the FK ids a `createProjectRequest` call needs.
 */
async function seedActors(): Promise<{
  companyId: string;
  expertProfileId: string;
  createdByUserId: string;
}> {
  const creator = await userFactory();

  const [company] = await db
    .insert(companies)
    .values({ name: 'Acme Co', isPersonal: true })
    .returning();
  if (company === undefined) {
    throw new Error('company insert failed');
  }

  await db
    .insert(companyMembers)
    .values({ companyId: company.id, userId: creator.id, role: 'owner' });

  const expert = await expertDraftFactory();

  return {
    companyId: company.id,
    expertProfileId: expert.id,
    createdByUserId: creator.id,
  };
}

/** Inserts a product under a fresh category in the seeded Salesforce vertical. */
async function seedProduct(): Promise<string> {
  const vertical = await referenceDataRepository.getSalesforceVertical();
  const suffix = randomUUID().slice(0, 8);
  const [cat] = await db
    .insert(categories)
    .values({ verticalId: vertical.id, name: `Cat ${suffix}`, slug: `cat-${suffix}`, sortOrder: 0 })
    .returning();
  if (cat === undefined) {
    throw new Error('category insert failed');
  }
  const [product] = await db
    .insert(products)
    .values({
      verticalId: vertical.id,
      categoryId: cat.id,
      name: `Product ${suffix}`,
      slug: `product-${suffix}`,
      sortOrder: 0,
    })
    .returning();
  if (product === undefined) {
    throw new Error('product insert failed');
  }
  return product.id;
}

// ── createProjectRequest ────────────────────────────────────────────

describe('projectRequestsRepository.createProjectRequest', () => {
  it('creates a direct request with empty relation arrays, defaulting source/sendTo', async () => {
    const { companyId, expertProfileId, createdByUserId } = await seedActors();

    const row = await projectRequestsRepository.createProjectRequest({
      request: {
        companyId,
        expertProfileId,
        createdByUserId,
        title: 'Lead routing rebuild',
        description: '<p>Rebuild lead routing in Flow with proper assignment rules.</p>',
      },
      tagIds: [],
      productIds: [],
      documents: [],
    });

    expect(row.id).toBeDefined();
    expect(row.companyId).toBe(companyId);
    expect(row.expertProfileId).toBe(expertProfileId);
    expect(row.createdByUserId).toBe(createdByUserId);
    expect(row.sendTo).toBe('direct'); // default
    // A submitted direct request invites its expert WITH their automatic EOI.
    expect(row.status).toBe('eoi_submitted');
    expect(row.source).toBe('manual'); // default
    expect(row.title).toBe('Lead routing rebuild');
    expect(row.createdAt).toBeInstanceOf(Date);
    expect(row.deletedAt).toBeNull();

    // No junction/child rows were written.
    const tags = await db
      .select()
      .from(projectRequestTags)
      .where(eq(projectRequestTags.projectRequestId, row.id));
    const prods = await db
      .select()
      .from(projectRequestProducts)
      .where(eq(projectRequestProducts.projectRequestId, row.id));
    const docs = await db
      .select()
      .from(projectRequestDocuments)
      .where(eq(projectRequestDocuments.projectRequestId, row.id));
    expect(tags).toHaveLength(0);
    expect(prods).toHaveLength(0);
    expect(docs).toHaveLength(0);
  });

  it('stamps the default Balo fee (2500 bps) when none is supplied', async () => {
    const { companyId, expertProfileId, createdByUserId } = await seedActors();

    const row = await projectRequestsRepository.createProjectRequest({
      request: {
        companyId,
        expertProfileId,
        createdByUserId,
        title: 'Lead routing rebuild',
        description: '<p>Rebuild lead routing in Flow with proper assignment rules.</p>',
      },
      tagIds: [],
      productIds: [],
      documents: [],
    });

    expect(row.baloFeeBps).toBe(2500);
  });

  it('round-trips briefFacts through findByIdWithRelations, and reads null without them', async () => {
    const { companyId, expertProfileId, createdByUserId } = await seedActors();
    const base = {
      companyId,
      expertProfileId,
      createdByUserId,
      title: 'Lead routing rebuild',
      description: '<p>Rebuild lead routing in Flow with proper assignment rules.</p>',
    };

    const withFacts = await projectRequestsRepository.createProjectRequest({
      request: {
        ...base,
        briefFacts: {
          deadline: { basis: 'assumed' },
          user_count: { value: '10_to_50', basis: 'confirmed' },
        },
      },
      tagIds: [],
      productIds: [],
      documents: [],
    });
    const without = await projectRequestsRepository.createProjectRequest({
      request: base,
      tagIds: [],
      productIds: [],
      documents: [],
    });

    const foundWith = await projectRequestsRepository.findByIdWithRelations(withFacts.id);
    const foundWithout = await projectRequestsRepository.findByIdWithRelations(without.id);

    expect(foundWith?.briefFacts).toEqual({
      deadline: { basis: 'assumed' },
      user_count: { value: '10_to_50', basis: 'confirmed' },
    });
    expect(foundWithout?.briefFacts).toBeNull();
  });

  it('invites the direct expert with an automatic EOI but seeds no message (BAL-212: nothing auto-posts)', async () => {
    const { companyId, expertProfileId, createdByUserId } = await seedActors();

    const row = await projectRequestsRepository.createProjectRequest({
      request: {
        companyId,
        expertProfileId,
        createdByUserId,
        title: 'Lead routing rebuild',
        description: '<p>Rebuild lead routing in Flow with proper assignment rules.</p>',
      },
      tagIds: [],
      productIds: [],
      documents: [],
    });

    // The target expert is invited in the same transaction, attributed to the submitting
    // client, and their thread is provisioned eagerly (as `invite()` does). Their automatic EOI
    // OPENS the track, so the client sees them under the same rule as every other expert.
    const relationships = await db
      .select({
        id: requestExpertRelationships.id,
        expertProfileId: requestExpertRelationships.expertProfileId,
        status: requestExpertRelationships.status,
        invitedByUserId: requestExpertRelationships.invitedByUserId,
        openedAt: requestExpertRelationships.openedAt,
      })
      .from(requestExpertRelationships)
      .where(eq(requestExpertRelationships.projectRequestId, row.id));
    expect(relationships).toEqual([
      {
        id: expect.any(String),
        expertProfileId,
        status: 'eoi_submitted',
        invitedByUserId: createdByUserId,
        openedAt: expect.any(Date),
      },
    ]);
    const [relationship] = relationships;

    const eois = await db
      .select({
        relationshipId: expressionsOfInterest.relationshipId,
        projectRequestId: expressionsOfInterest.projectRequestId,
        expertProfileId: expressionsOfInterest.expertProfileId,
        message: expressionsOfInterest.message,
      })
      .from(expressionsOfInterest)
      .where(eq(expressionsOfInterest.projectRequestId, row.id));
    expect(eois).toStrictEqual([
      {
        relationshipId: relationship?.id,
        projectRequestId: row.id,
        expertProfileId,
        message: DIRECT_REQUEST_EOI_MESSAGE,
      },
    ]);

    // The stored request agrees with the returned row — the advance's rollup was a no-op.
    const stored = await projectRequestsRepository.findById(row.id);
    expect(stored?.status).toBe('eoi_submitted');
    const contexts = await db
      .select({ conversationId: conversationContexts.conversationId })
      .from(conversationContexts)
      .where(
        and(
          eq(conversationContexts.contextType, 'relationship'),
          eq(conversationContexts.contextId, relationship?.id ?? '')
        )
      );
    expect(contexts).toHaveLength(1);

    // BAL-212 guard: the originally-reported "Hi! The expert has submitted their interest in
    // this project" auto-post must stay impossible — the thread exists but is EMPTY, and the
    // only message-write path is the user's own composer. Fails loudly if anyone re-introduces
    // an auto-seeded message on submit.

    // BAL-424: messages reach the relationship through `conversation_contexts`, not an FK.
    const messages = await db
      .select({ id: conversationMessages.id })
      .from(conversationMessages)
      .innerJoin(
        conversationContexts,
        and(
          eq(conversationContexts.conversationId, conversationMessages.conversationId),
          eq(conversationContexts.contextType, 'relationship')
        )
      )
      .innerJoin(
        requestExpertRelationships,
        eq(requestExpertRelationships.id, conversationContexts.contextId)
      )
      .where(eq(requestExpertRelationships.projectRequestId, row.id));
    expect(messages).toHaveLength(0);
  });

  it('creates a match request (no expert) — sendTo=match, expertProfileId null', async () => {
    const { companyId, createdByUserId } = await seedActors();

    const row = await projectRequestsRepository.createProjectRequest({
      request: {
        companyId,
        createdByUserId,
        sendTo: 'match',
        title: 'Find me an expert',
        description: '<p>Looking for someone to scope a Service Cloud migration.</p>',
      },
      tagIds: [],
      productIds: [],
      documents: [],
    });

    expect(row.sendTo).toBe('match');
    expect(row.expertProfileId).toBeNull();
    expect(row.status).toBe('requested');
    const relationships = await db
      .select({ id: requestExpertRelationships.id })
      .from(requestExpertRelationships)
      .where(eq(requestExpertRelationships.projectRequestId, row.id));
    expect(relationships).toHaveLength(0);
  });

  it('inserts tags, products, and documents in one transaction with the parent', async () => {
    const { companyId, expertProfileId, createdByUserId } = await seedActors();

    const tagA = await projectTagFactory();
    const tagB = await projectTagFactory();
    const productA = await seedProduct();
    const productB = await seedProduct();

    const row = await projectRequestsRepository.createProjectRequest({
      request: {
        companyId,
        expertProfileId,
        createdByUserId,
        title: 'Full brief',
        description: '<p>Brief with tags, products, and attachments.</p>',
      },
      tagIds: [tagA.id, tagB.id],
      productIds: [productA, productB],
      documents: [
        {
          r2Key: `project-documents/${companyId}/${createdByUserId}/${randomUUID()}`,
          fileName: 'scope.pdf',
          contentType: 'application/pdf',
          sizeBytes: 2048,
        },
        {
          r2Key: `project-documents/${companyId}/${createdByUserId}/${randomUUID()}`,
          fileName: 'diagram.png',
          contentType: 'image/png',
          sizeBytes: 4096,
        },
      ],
    });

    const tagRows = await db
      .select()
      .from(projectRequestTags)
      .where(eq(projectRequestTags.projectRequestId, row.id));
    const productRows = await db
      .select()
      .from(projectRequestProducts)
      .where(eq(projectRequestProducts.projectRequestId, row.id));
    const docRows = await db
      .select()
      .from(projectRequestDocuments)
      .where(eq(projectRequestDocuments.projectRequestId, row.id));

    expect(tagRows.map((t) => t.projectTagId).sort()).toEqual([tagA.id, tagB.id].sort());
    expect(productRows.map((p) => p.productId).sort()).toEqual([productA, productB].sort());
    expect(docRows.map((d) => d.fileName).sort()).toEqual(['diagram.png', 'scope.pdf']);
    expect(docRows.every((d) => d.sizeBytes > 0)).toBe(true);
  });

  it('rolls back the whole transaction on a duplicate document r2_key (unique constraint)', async () => {
    const { companyId, expertProfileId, createdByUserId } = await seedActors();
    const dupKey = `project-documents/${companyId}/${createdByUserId}/${randomUUID()}`;

    await expect(
      projectRequestsRepository.createProjectRequest({
        request: {
          companyId,
          expertProfileId,
          createdByUserId,
          title: 'Dup docs',
          description: '<p>Two documents share an r2 key.</p>',
        },
        tagIds: [],
        productIds: [],
        documents: [
          { r2Key: dupKey, fileName: 'a.pdf', contentType: 'application/pdf', sizeBytes: 1 },
          { r2Key: dupKey, fileName: 'b.pdf', contentType: 'application/pdf', sizeBytes: 1 },
        ],
      })
    ).rejects.toThrow();

    // Nothing persisted — the parent insert rolled back with the failed child.
    const docs = await db
      .select()
      .from(projectRequestDocuments)
      .where(eq(projectRequestDocuments.r2Key, dupKey));
    expect(docs).toHaveLength(0);
  });

  it('throws when a tag id does not exist (restrict FK)', async () => {
    const { companyId, expertProfileId, createdByUserId } = await seedActors();

    await expect(
      projectRequestsRepository.createProjectRequest({
        request: {
          companyId,
          expertProfileId,
          createdByUserId,
          title: 'Unknown tag',
          description: '<p>Should violate the project_tag_id FK.</p>',
        },
        tagIds: [randomUUID()],
        productIds: [],
        documents: [],
      })
    ).rejects.toThrow();
  });

  it('accepts an explicit source=quickstart and status=draft (BAL-254/255 forward-compat)', async () => {
    const { companyId, expertProfileId, createdByUserId } = await seedActors();

    const row = await projectRequestsRepository.createProjectRequest({
      request: {
        companyId,
        expertProfileId,
        createdByUserId,
        title: 'Quick start: health check',
        description: '<p>Productized org health-check package from a quick start.</p>',
        source: 'quickstart',
        status: 'draft',
      },
      tagIds: [],
      productIds: [],
      documents: [],
    });

    expect(row.source).toBe('quickstart');
    expect(row.status).toBe('draft');
    // A draft is not submitted, so its expert is not invited yet.
    const relationships = await db
      .select({ id: requestExpertRelationships.id })
      .from(requestExpertRelationships)
      .where(eq(requestExpertRelationships.projectRequestId, row.id));
    expect(relationships).toHaveLength(0);
  });

  // ── routing CHECK constraint (both directions) ──────────────────────

  it('rejects a direct request with a null expert (CHECK constraint)', async () => {
    const { companyId, createdByUserId } = await seedActors();

    await expect(
      projectRequestsRepository.createProjectRequest({
        request: {
          companyId,
          createdByUserId,
          sendTo: 'direct',
          // expertProfileId intentionally omitted → null
          title: 'Direct without expert',
          description: '<p>Should violate project_requests_direct_requires_expert.</p>',
        },
        tagIds: [],
        productIds: [],
        documents: [],
      })
    ).rejects.toThrow();
  });

  it('rejects a match request with a non-null expert (CHECK constraint)', async () => {
    const { companyId, expertProfileId, createdByUserId } = await seedActors();

    await expect(
      projectRequestsRepository.createProjectRequest({
        request: {
          companyId,
          expertProfileId,
          createdByUserId,
          sendTo: 'match',
          title: 'Match with expert',
          description: '<p>Should violate project_requests_direct_requires_expert.</p>',
        },
        tagIds: [],
        productIds: [],
        documents: [],
      })
    ).rejects.toThrow();
  });

  // ── FK enforcement ──────────────────────────────────────────────────

  it('throws on a non-existent companyId (FK enforcement)', async () => {
    const { expertProfileId, createdByUserId } = await seedActors();

    await expect(
      projectRequestsRepository.createProjectRequest({
        request: {
          companyId: randomUUID(),
          expertProfileId,
          createdByUserId,
          title: 'Orphan company',
          description: '<p>Should fail the company_id foreign key constraint.</p>',
        },
        tagIds: [],
        productIds: [],
        documents: [],
      })
    ).rejects.toThrow();
  });

  it('throws on a non-existent expertProfileId (FK enforcement)', async () => {
    const { companyId, createdByUserId } = await seedActors();

    await expect(
      projectRequestsRepository.createProjectRequest({
        request: {
          companyId,
          expertProfileId: randomUUID(),
          createdByUserId,
          title: 'Orphan expert',
          description: '<p>Should fail the expert_profile_id foreign key constraint.</p>',
        },
        tagIds: [],
        productIds: [],
        documents: [],
      })
    ).rejects.toThrow();
  });

  it('throws on a non-existent createdByUserId (FK enforcement)', async () => {
    const { companyId, expertProfileId } = await seedActors();

    await expect(
      projectRequestsRepository.createProjectRequest({
        request: {
          companyId,
          expertProfileId,
          createdByUserId: randomUUID(),
          title: 'Orphan creator',
          description: '<p>Should fail the created_by_user_id foreign key constraint.</p>',
        },
        tagIds: [],
        productIds: [],
        documents: [],
      })
    ).rejects.toThrow();
  });
});

// ── createProjectRequest — case provenance ──────────────────────────

async function convertedFromCaseAuditRows(requestId: string) {
  return db
    .select()
    .from(auditEvents)
    .where(
      and(
        eq(auditEvents.entityId, requestId),
        eq(auditEvents.action, 'project_request.converted_from_case')
      )
    );
}

describe('projectRequestsRepository.createProjectRequest — case provenance', () => {
  it('persists source_case_id and writes exactly one converted_from_case audit row', async () => {
    const { companyId, expertProfileId, createdByUserId } = await seedActors();
    const { engagement } = await caseEngagementFactory({ companyId, expertProfileId });

    const row = await projectRequestsRepository.createProjectRequest({
      request: {
        companyId,
        expertProfileId,
        createdByUserId,
        sourceCaseId: engagement.id,
        title: 'Finish the routing rebuild',
        description: '<p>Carry the case work into a project.</p>',
      },
      tagIds: [],
      productIds: [],
      documents: [],
    });

    expect(row.sourceCaseId).toBe(engagement.id);
    expect((await projectRequestsRepository.findById(row.id))?.sourceCaseId).toBe(engagement.id);

    const audits = await convertedFromCaseAuditRows(row.id);
    expect(audits).toHaveLength(1);
    const [audit] = audits;
    expect(audit?.actorUserId).toBe(createdByUserId);
    expect(audit?.entityType).toBe('project_request');
    expect(audit?.metadata).toEqual({ sourceCaseId: engagement.id });
    expect(Object.keys(audit?.metadata ?? {})).toEqual(['sourceCaseId']);
  });

  it('writes NO converted_from_case audit row for a request without a case', async () => {
    const { companyId, expertProfileId, createdByUserId } = await seedActors();

    const row = await projectRequestsRepository.createProjectRequest({
      request: {
        companyId,
        expertProfileId,
        createdByUserId,
        title: 'Lead routing rebuild',
        description: '<p>No case behind this one.</p>',
      },
      tagIds: [],
      productIds: [],
      documents: [],
    });

    expect(row.sourceCaseId).toBeNull();
    expect(await convertedFromCaseAuditRows(row.id)).toHaveLength(0);
  });

  it('rejects an unknown source_case_id (FK) and leaves no request row behind', async () => {
    const { companyId, expertProfileId, createdByUserId } = await seedActors();
    const title = `Orphan case ${randomUUID()}`;

    await expect(
      projectRequestsRepository.createProjectRequest({
        request: {
          companyId,
          expertProfileId,
          createdByUserId,
          sourceCaseId: randomUUID(),
          title,
          description: '<p>Should fail the source_case_id foreign key.</p>',
        },
        tagIds: [],
        productIds: [],
        documents: [],
      })
    ).rejects.toMatchObject({ code: '23503', constraint_name: 'project_requests_source_case_fk' });

    const rows = await db
      .select({ id: projectRequests.id })
      .from(projectRequests)
      .where(eq(projectRequests.title, title));
    expect(rows).toHaveLength(0);
  });

  it('nulls source_case_id on a case hard-delete while the audit row keeps the provenance', async () => {
    const { companyId, expertProfileId, createdByUserId } = await seedActors();
    const { engagement } = await caseEngagementFactory({ companyId, expertProfileId });
    const row = await projectRequestsRepository.createProjectRequest({
      request: {
        companyId,
        expertProfileId,
        createdByUserId,
        sourceCaseId: engagement.id,
        title: 'Outlives its case',
        description: '<p>The case goes away; the request stays.</p>',
      },
      tagIds: [],
      productIds: [],
      documents: [],
    });

    await db.delete(engagements).where(eq(engagements.id, engagement.id));

    const read = await projectRequestsRepository.findById(row.id);
    expect(read?.id).toBe(row.id);
    expect(read?.sourceCaseId).toBeNull();
    const audits = await convertedFromCaseAuditRows(row.id);
    expect(audits).toHaveLength(1);
    expect(audits[0]?.metadata).toEqual({ sourceCaseId: engagement.id });
  });
});

// ── findById ────────────────────────────────────────────────────────

describe('projectRequestsRepository.findById', () => {
  it('returns the row for a live request', async () => {
    const created = await projectRequestFactory();

    const found = await projectRequestsRepository.findById(created.id);

    expect(found).toBeDefined();
    expect(found?.id).toBe(created.id);
    expect(found?.title).toBe(created.title);
  });

  it('returns undefined for a soft-deleted row', async () => {
    const created = await projectRequestFactory({ deletedAt: new Date() });

    const found = await projectRequestsRepository.findById(created.id);

    expect(found).toBeUndefined();
  });

  it('returns undefined for an unknown id', async () => {
    const found = await projectRequestsRepository.findById(randomUUID());

    expect(found).toBeUndefined();
  });
});

// ── findDocumentInRequest ───────────────────────────────────────────

describe('projectRequestsRepository.findDocumentInRequest', () => {
  async function seedDocument(
    projectRequestId: string,
    deletedAt: Date | null = null
  ): Promise<{ id: string; r2Key: string }> {
    const r2Key = `project-documents/${randomUUID()}`;
    const [doc] = await db
      .insert(projectRequestDocuments)
      .values({
        projectRequestId,
        r2Key,
        fileName: 'brief.pdf',
        contentType: 'application/pdf',
        sizeBytes: 1024,
        deletedAt,
      })
      .returning();
    if (doc === undefined) {
      throw new Error('document insert failed');
    }
    return { id: doc.id, r2Key };
  }

  it('returns the key and file name of a live document on the request', async () => {
    const request = await projectRequestFactory();
    const doc = await seedDocument(request.id);

    const found = await projectRequestsRepository.findDocumentInRequest(doc.id, request.id);

    expect(found).toEqual({ id: doc.id, r2Key: doc.r2Key, fileName: 'brief.pdf' });
  });

  it('returns undefined for a document that belongs to another request', async () => {
    const request = await projectRequestFactory();
    const other = await projectRequestFactory();
    const doc = await seedDocument(other.id);

    const found = await projectRequestsRepository.findDocumentInRequest(doc.id, request.id);

    expect(found).toBeUndefined();
  });

  it('returns undefined for a soft-deleted document', async () => {
    const request = await projectRequestFactory();
    const doc = await seedDocument(request.id, new Date());

    const found = await projectRequestsRepository.findDocumentInRequest(doc.id, request.id);

    expect(found).toBeUndefined();
  });

  it('returns undefined for an unknown id', async () => {
    const request = await projectRequestFactory();

    const found = await projectRequestsRepository.findDocumentInRequest(randomUUID(), request.id);

    expect(found).toBeUndefined();
  });
});

// ── findStoredDocumentKeys (BAL-709) ────────────────────────────────

describe('projectRequestsRepository.findStoredDocumentKeys', () => {
  async function seedKey(projectRequestId: string, deletedAt: Date | null = null): Promise<string> {
    const r2Key = `project-documents/${randomUUID()}/${randomUUID()}/${randomUUID()}`;
    await db.insert(projectRequestDocuments).values({
      projectRequestId,
      r2Key,
      fileName: 'brief.pdf',
      contentType: 'application/pdf',
      sizeBytes: 1024,
      deletedAt,
    });
    return r2Key;
  }

  it('returns live keys AND soft-deleted keys, and omits unknown ones', async () => {
    const request = await projectRequestFactory();
    const live = await seedKey(request.id);
    const tombstoned = await seedKey(request.id, new Date());
    const unknown = `project-documents/${randomUUID()}/${randomUUID()}/${randomUUID()}`;

    const found = await projectRequestsRepository.findStoredDocumentKeys([
      live,
      tombstoned,
      unknown,
    ]);

    expect(found).toEqual(new Set([live, tombstoned]));
  });

  it('does not return a key that only a brief parse names (a private file has no document row)', async () => {
    const request = await projectRequestFactory();
    const shared = await seedKey(request.id);
    const privateKey = `project-documents/${randomUUID()}/${randomUUID()}/${randomUUID()}`;
    const [user, company] = await Promise.all([userFactory(), companyFactory()]);

    await projectBriefParsesRepository.create({
      companyId: company.id,
      requestedByUserId: user.id,
      source: 'requester',
      sourceText: null,
      followUp: null,
      sourceDocuments: [
        { r2Key: shared, fileName: 'brief.pdf', contentType: 'application/pdf', sizeBytes: 1024 },
        { r2Key: privateKey, fileName: 'call.vtt', contentType: 'text/vtt', sizeBytes: 2048 },
      ],
    });

    const found = await projectRequestsRepository.findStoredDocumentKeys([shared, privateKey]);

    expect(found).toEqual(new Set([shared]));
  });

  it('returns an empty set for empty input', async () => {
    expect(await projectRequestsRepository.findStoredDocumentKeys([])).toEqual(new Set());
  });
});

// ── transitionStatus ─────────────────────────────────────────────────

describe('projectRequestsRepository.transitionStatus', () => {
  it('advances a request through a legal transition and persists it', async () => {
    const created = await projectRequestFactory({ status: 'requested' });

    const updated = await projectRequestsRepository.transitionStatus({
      id: created.id,
      to: 'experts_invited',
    });

    expect(updated.status).toBe('experts_invited');

    // Persisted (not just returned).
    const reloaded = await projectRequestsRepository.findById(created.id);
    expect(reloaded?.status).toBe('experts_invited');
  });

  it('throws InvalidStatusTransitionError on an illegal transition and leaves the row unchanged', async () => {
    const created = await projectRequestFactory({ status: 'requested' });

    await expect(
      // requested → accepted is not a legal edge.
      projectRequestsRepository.transitionStatus({ id: created.id, to: 'accepted' })
    ).rejects.toBeInstanceOf(InvalidStatusTransitionError);

    const reloaded = await projectRequestsRepository.findById(created.id);
    expect(reloaded?.status).toBe('requested');
  });

  it('throws when expectedFrom does not match the live status', async () => {
    const created = await projectRequestFactory({ status: 'requested' });

    await expect(
      projectRequestsRepository.transitionStatus({
        id: created.id,
        to: 'experts_invited',
        expectedFrom: 'draft', // live status is 'requested'
      })
    ).rejects.toBeInstanceOf(InvalidStatusTransitionError);

    const reloaded = await projectRequestsRepository.findById(created.id);
    expect(reloaded?.status).toBe('requested');
  });

  it('advances when expectedFrom matches the live status', async () => {
    const created = await projectRequestFactory({ status: 'requested' });

    const updated = await projectRequestsRepository.transitionStatus({
      id: created.id,
      to: 'experts_invited',
      expectedFrom: 'requested',
    });

    expect(updated.status).toBe('experts_invited');
  });

  it('throws for an unknown id', async () => {
    await expect(
      projectRequestsRepository.transitionStatus({ id: randomUUID(), to: 'experts_invited' })
    ).rejects.toThrow();
  });

  it('throws for a soft-deleted request', async () => {
    const created = await projectRequestFactory({ status: 'requested', deletedAt: new Date() });

    await expect(
      projectRequestsRepository.transitionStatus({ id: created.id, to: 'experts_invited' })
    ).rejects.toThrow();
  });

  it('rejects any out-edge from the terminal kickoff_approved status', async () => {
    const created = await projectRequestFactory({ status: 'kickoff_approved' });

    await expect(
      projectRequestsRepository.transitionStatus({ id: created.id, to: 'accepted' })
    ).rejects.toBeInstanceOf(InvalidStatusTransitionError);
  });
});

// ── findByIdWithRelations ────────────────────────────────────────────

describe('projectRequestsRepository.findByIdWithRelations', () => {
  it('hydrates company, creator, tags, products, documents, relationships, and budget/timeline', async () => {
    // A request with a budget range + timeline, plus its target expert.
    const request = await projectRequestFactory({
      title: 'Hydration brief',
      budgetMinCents: 4_500_000,
      budgetMaxCents: 7_000_000,
      budgetCurrency: 'aud',
      timeline: 'Target go-live: end of Q3',
    });
    if (request.expertProfileId === null) {
      throw new Error('expected a direct request with a target expert');
    }

    // Tags (junction rows) + products (junction rows) + documents (child rows).
    const tagA = await projectTagFactory();
    const tagB = await projectTagFactory();
    await db.insert(projectRequestTags).values([
      { projectRequestId: request.id, projectTagId: tagA.id },
      { projectRequestId: request.id, projectTagId: tagB.id },
    ]);

    const productId = await seedProduct();
    await db.insert(projectRequestProducts).values({ projectRequestId: request.id, productId });

    await db.insert(projectRequestDocuments).values({
      projectRequestId: request.id,
      r2Key: `project-documents/${randomUUID()}`,
      fileName: 'scope.pdf',
      contentType: 'application/pdf',
      sizeBytes: 2048,
    });

    // One live relationship for the request's own expert (so expertProfile.user hydrates).
    const { relationship } = await requestExpertRelationshipFactory({
      projectRequestId: request.id,
      expertProfileId: request.expertProfileId,
    });

    const found = await projectRequestsRepository.findByIdWithRelations(request.id);

    expect(found).toBeDefined();
    if (found === undefined) {
      throw new Error('expected the request to hydrate');
    }

    // Top-level row + the new budget/timeline columns round-trip.
    expect(found.id).toBe(request.id);
    expect(found.title).toBe('Hydration brief');
    expect(found.budgetMinCents).toBe(4_500_000);
    expect(found.budgetMaxCents).toBe(7_000_000);
    expect(found.budgetCurrency).toBe('aud');
    expect(found.timeline).toBe('Target go-live: end of Q3');

    // Company + creator.
    expect(found.company.id).toBe(request.companyId);
    expect(found.company.name).toBeDefined();
    expect(found.createdByUser.id).toBe(request.createdByUserId);
    expect(found.createdByUser.email).toBeDefined();

    // Tags + products + documents.
    expect(found.tags.map((t) => t.projectTag.id).sort()).toEqual([tagA.id, tagB.id].sort());
    expect(found.products.map((p) => p.product.id)).toEqual([productId]);
    expect(found.documents).toHaveLength(1);
    const [doc] = found.documents;
    expect(doc?.fileName).toBe('scope.pdf');
    expect(doc?.sizeBytes).toBe(2048);
    expect(doc?.contentType).toBe('application/pdf');

    // Relationship + nested expert user identity.
    expect(found.relationships).toHaveLength(1);
    const [rel] = found.relationships;
    expect(rel?.id).toBe(relationship.id);
    expect(rel?.expertProfileId).toBe(request.expertProfileId);
    expect(rel?.status).toBe('invited');
    expect(rel?.invitedAt).toBeInstanceOf(Date);
    // `updatedAt` feeds the pipeline-health "last activity" derivation.
    expect(rel?.updatedAt).toBeInstanceOf(Date);
    expect(rel?.expertProfile.id).toBe(request.expertProfileId);
    expect(rel?.expertProfile.user.id).toBeDefined();
    // No EOI / message seeded → both child collections are empty.
    expect(rel?.expressionsOfInterest).toHaveLength(0);
    expect(rel?.conversationMessages).toHaveLength(0);
  });

  it('hydrates the live EOI and only the newest live conversation message per relationship (messages limit 1, newest-first)', async () => {
    const request = await projectRequestFactory({ status: 'experts_invited' });
    if (request.expertProfileId === null) {
      throw new Error('expected a direct request with a target expert');
    }

    const { relationship, conversationId } = await requestExpertRelationshipFactory({
      projectRequestId: request.id,
      expertProfileId: request.expertProfileId,
    });

    // A message sender (a client member or admin in production — any user here).
    const sender = await userFactory();

    const older = new Date('2026-01-01T00:00:00.000Z');
    const newer = new Date('2026-02-01T00:00:00.000Z');

    // Exactly ONE EOI per relationship — the unique
    // `expression_of_interest_relationship_idx` enforces 1:1 (a relationship can
    // never hold two EOIs), so the live one must hydrate as a single-element array.
    await db.insert(expressionsOfInterest).values({
      relationshipId: relationship.id,
      projectRequestId: request.id,
      expertProfileId: request.expertProfileId,
      message: '<p>The pitch.</p>',
      submittedAt: newer,
    });

    // Messages are 1:many — two live messages, only the newest should hydrate. BAL-424:
    // they hang off the relationship's CONVERSATION and are grafted back on, so this test
    // is also the shape-preservation guard for that graft.
    await db.insert(conversationMessages).values([
      {
        conversationId,
        senderUserId: sender.id,
        body: '<p>Older.</p>',
        createdAt: older,
      },
      {
        conversationId,
        senderUserId: sender.id,
        body: '<p>Newer.</p>',
        createdAt: newer,
      },
    ]);

    const found = await projectRequestsRepository.findByIdWithRelations(request.id);
    expect(found).toBeDefined();
    const [rel] = found?.relationships ?? [];
    expect(rel).toBeDefined();

    // The relationship's single live EOI hydrates with its submittedAt AND its
    // sanitised-HTML `message` (read-shape: the expert lens re-reads its own pitch).
    expect(rel?.expressionsOfInterest).toHaveLength(1);
    expect(rel?.expressionsOfInterest[0]?.submittedAt.getTime()).toBe(newer.getTime());
    expect(rel?.expressionsOfInterest[0]?.message).toBe('<p>The pitch.</p>');
    // messages limit:1 newest-first → exactly the newer message (older excluded by limit).
    expect(rel?.conversationMessages).toHaveLength(1);
    expect(rel?.conversationMessages[0]?.createdAt.getTime()).toBe(newer.getTime());
  });

  it('excludes a soft-deleted EOI and a soft-deleted message from the hydration', async () => {
    const request = await projectRequestFactory({ status: 'experts_invited' });
    if (request.expertProfileId === null) {
      throw new Error('expected a direct request with a target expert');
    }

    const { relationship, conversationId } = await requestExpertRelationshipFactory({
      projectRequestId: request.id,
      expertProfileId: request.expertProfileId,
    });
    const sender = await userFactory();

    const live = new Date('2026-01-01T00:00:00.000Z');
    const deletedNewer = new Date('2026-03-01T00:00:00.000Z');

    // The relationship's single EOI is soft-deleted → no live EOI hydrates.
    // (The 1:1 unique index means a live + deleted EOI can't co-exist on one
    // relationship, so the EOI exclusion case is the row being removed outright.)
    await db.insert(expressionsOfInterest).values({
      relationshipId: relationship.id,
      projectRequestId: request.id,
      expertProfileId: request.expertProfileId,
      message: '<p>Removed pitch.</p>',
      submittedAt: deletedNewer,
      deletedAt: new Date(),
    });

    // Messages are 1:many — the NEWER message is soft-deleted → the older live one wins.
    await db.insert(conversationMessages).values([
      {
        conversationId,
        senderUserId: sender.id,
        body: '<p>Live.</p>',
        createdAt: live,
      },
      {
        conversationId,
        senderUserId: sender.id,
        body: '<p>Removed.</p>',
        createdAt: deletedNewer,
        deletedAt: new Date(),
      },
    ]);

    const found = await projectRequestsRepository.findByIdWithRelations(request.id);
    const [rel] = found?.relationships ?? [];

    // The soft-deleted EOI is excluded → empty.
    expect(rel?.expressionsOfInterest).toHaveLength(0);
    // The soft-deleted newer message is excluded → the older live message wins.
    expect(rel?.conversationMessages).toHaveLength(1);
    expect(rel?.conversationMessages[0]?.createdAt.getTime()).toBe(live.getTime());
  });

  it('BAL-540: the `proposals` existence sub-relation EXCLUDES a soft-deleted proposal', async () => {
    const request = await projectRequestFactory({ status: 'experts_invited' });
    if (request.expertProfileId === null) {
      throw new Error('expected a direct request with a target expert');
    }
    const { relationship } = await requestExpertRelationshipFactory({
      projectRequestId: request.id,
      expertProfileId: request.expertProfileId,
    });

    // The track's ONLY proposal is soft-deleted. Without the `deleted_at IS NULL` filter this
    // sub-relation still returned it, and `resolveEndedTrackView`'s `hadProposal` told a
    // de-participated expert their proposal was withdrawn when no live proposal ever existed.
    await db.insert(proposals).values({
      relationshipId: relationship.id,
      projectRequestId: request.id,
      expertProfileId: request.expertProfileId,
      status: 'withdrawn',
      pricingMethod: 'fixed',
      version: 1,
      isCurrent: true,
      overview: '<p>Removed proposal.</p>',
      priceCents: 500_000,
      deletedAt: new Date(),
    });

    const found = await projectRequestsRepository.findByIdWithRelations(request.id);
    const [rel] = found?.relationships ?? [];
    expect(rel).toBeDefined();
    expect(rel?.proposals).toHaveLength(0);
  });

  it('BAL-540: the `proposals` existence sub-relation INCLUDES a live proposal (not vacuous)', async () => {
    const request = await projectRequestFactory({ status: 'proposal_submitted' });
    if (request.expertProfileId === null) {
      throw new Error('expected a direct request with a target expert');
    }
    const { relationship } = await requestExpertRelationshipFactory({
      projectRequestId: request.id,
      expertProfileId: request.expertProfileId,
      values: { status: 'proposal_submitted' },
    });
    await db.insert(proposals).values({
      relationshipId: relationship.id,
      projectRequestId: request.id,
      expertProfileId: request.expertProfileId,
      status: 'submitted',
      pricingMethod: 'fixed',
      version: 1,
      isCurrent: true,
      overview: '<p>Live proposal.</p>',
      priceCents: 500_000,
    });

    const found = await projectRequestsRepository.findByIdWithRelations(request.id);
    const [rel] = found?.relationships ?? [];
    expect(rel?.proposals).toHaveLength(1);
  });

  it('round-trips a null/default budget (legacy-shaped request)', async () => {
    const request = await projectRequestFactory({ title: 'No budget brief' });

    const found = await projectRequestsRepository.findByIdWithRelations(request.id);

    expect(found?.budgetMinCents).toBeNull();
    expect(found?.budgetMaxCents).toBeNull();
    expect(found?.budgetCurrency).toBe('aud'); // schema default backfill
    expect(found?.timeline).toBeNull();
    expect(found?.tags).toHaveLength(0);
    expect(found?.products).toHaveLength(0);
    expect(found?.documents).toHaveLength(0);
    expect(found?.relationships).toHaveLength(0);
  });

  it('returns undefined for a soft-deleted request', async () => {
    const request = await projectRequestFactory({ deletedAt: new Date() });

    const found = await projectRequestsRepository.findByIdWithRelations(request.id);

    expect(found).toBeUndefined();
  });

  it('returns undefined for an unknown id', async () => {
    const found = await projectRequestsRepository.findByIdWithRelations(randomUUID());

    expect(found).toBeUndefined();
  });

  it('excludes a soft-deleted child document from the hydrated result', async () => {
    const request = await projectRequestFactory();

    await db.insert(projectRequestDocuments).values([
      {
        projectRequestId: request.id,
        r2Key: `project-documents/${randomUUID()}`,
        fileName: 'live.pdf',
        contentType: 'application/pdf',
        sizeBytes: 1024,
      },
      {
        projectRequestId: request.id,
        r2Key: `project-documents/${randomUUID()}`,
        fileName: 'removed.pdf',
        contentType: 'application/pdf',
        sizeBytes: 1024,
        deletedAt: new Date(),
      },
    ]);

    const found = await projectRequestsRepository.findByIdWithRelations(request.id);

    expect(found?.documents.map((d) => d.fileName)).toEqual(['live.pdf']);
  });

  it('excludes a soft-deleted relationship from the hydrated result', async () => {
    const request = await projectRequestFactory();
    if (request.expertProfileId === null) {
      throw new Error('expected a direct request with a target expert');
    }

    await requestExpertRelationshipFactory({
      projectRequestId: request.id,
      expertProfileId: request.expertProfileId,
      values: { deletedAt: new Date() },
    });

    const found = await projectRequestsRepository.findByIdWithRelations(request.id);

    expect(found?.relationships).toHaveLength(0);
  });
});

// ── budget CHECK constraints ─────────────────────────────────────────

describe('project_requests budget CHECK constraints', () => {
  it('accepts a one-sided budget (min only, max null)', async () => {
    const request = await projectRequestFactory({
      budgetMinCents: 4_500_000,
      budgetMaxCents: null,
    });

    expect(request.budgetMinCents).toBe(4_500_000);
    expect(request.budgetMaxCents).toBeNull();
  });

  it('accepts a one-sided budget (max only, min null)', async () => {
    const request = await projectRequestFactory({
      budgetMinCents: null,
      budgetMaxCents: 7_000_000,
    });

    expect(request.budgetMinCents).toBeNull();
    expect(request.budgetMaxCents).toBe(7_000_000);
  });

  it('rejects an incoherent range where max < min (project_requests_budget_range)', async () => {
    await expect(
      projectRequestFactory({ budgetMinCents: 7_000_000, budgetMaxCents: 4_500_000 })
    ).rejects.toThrow();
  });

  it('rejects a negative budget_min_cents (project_requests_budget_min_nonneg)', async () => {
    await expect(projectRequestFactory({ budgetMinCents: -1 })).rejects.toThrow();
  });

  it('rejects a negative budget_max_cents (project_requests_budget_max_nonneg)', async () => {
    await expect(projectRequestFactory({ budgetMaxCents: -1 })).rejects.toThrow();
  });
});

// ── balo_fee_bps CHECK constraint ─────────────────────────────────────

describe('project_requests balo_fee_bps CHECK constraint (project_requests_balo_fee_bps_range)', () => {
  it('rejects a fee below the range (-1) with a 23514', async () => {
    await expect(projectRequestFactory({ baloFeeBps: -1 })).rejects.toMatchObject({
      code: '23514',
    });
  });

  it('rejects a fee above the range (10001) with a 23514', async () => {
    await expect(projectRequestFactory({ baloFeeBps: 10_001 })).rejects.toMatchObject({
      code: '23514',
    });
  });

  it('accepts the lower bound (0)', async () => {
    const request = await projectRequestFactory({ baloFeeBps: 0 });
    expect(request.baloFeeBps).toBe(0);
  });

  it('accepts the upper bound (10000)', async () => {
    const request = await projectRequestFactory({ baloFeeBps: 10_000 });
    expect(request.baloFeeBps).toBe(10_000);
  });
});

// ── Tax lock fixtures (BAL-713) ──────────────────────────────────────

/** Gives the request's company billing details in `countryCode` (raw: no company-country fill). */
async function seedBillingDetails(request: ProjectRequest, countryCode: string): Promise<void> {
  await db.insert(companyBillingDetails).values({
    companyId: request.companyId,
    legalName: 'Acme Legal Pty Ltd',
    countryCode,
    billingEmail: 'billing@acme.test',
    submittedByUserId: request.createdByUserId,
  });
}

/** The live seeded (migration 0146) Balo AU domestic rule, the GST one. */
async function auDomesticRule(): Promise<{ id: string; billingEntityId: string }> {
  const [row] = await db
    .select({ id: taxRules.id, billingEntityId: taxRules.billingEntityId })
    .from(taxRules)
    .innerJoin(billingEntities, eq(billingEntities.id, taxRules.billingEntityId))
    .where(
      and(
        eq(billingEntities.code, 'AU'),
        eq(taxRules.clientScope, 'domestic'),
        isNull(taxRules.deletedAt)
      )
    );
  if (row === undefined) throw new Error('seeded Balo AU domestic rule missing');
  return row;
}

async function setRuleEnabled(ruleId: string, enabled: boolean): Promise<void> {
  await db.update(taxRules).set({ enabled }).where(eq(taxRules.id, ruleId));
}

/** A complete GST lock, for seeding a request that has already locked. */
async function seededGstLock(): Promise<Partial<NewProjectRequest>> {
  const rule = await auDomesticRule();
  return {
    billingEntityId: rule.billingEntityId,
    taxRuleId: rule.id,
    taxRateBps: 1000,
    taxLabel: 'GST',
    taxCountryCode: 'AU',
    taxLockedAt: new Date(),
  };
}

async function auditRowsFor(
  requestId: string,
  action: string
): Promise<(typeof auditEvents.$inferSelect)[]> {
  return db
    .select()
    .from(auditEvents)
    .where(and(eq(auditEvents.entityId, requestId), eq(auditEvents.action, action)));
}

// ── confirmKickoffGate ───────────────────────────────────────────────

describe('projectRequestsRepository.confirmKickoffGate', () => {
  it('sets client_billing_confirmed_at when status is accepted, leaving the invoice step null', async () => {
    const created = await projectRequestFactory({ status: 'accepted' });

    const { request: updated, taxLock } = await projectRequestsRepository.confirmKickoffGate({
      id: created.id,
      gate: 'client_billing',
    });

    expect(updated.clientBillingConfirmedAt).toBeInstanceOf(Date);
    expect(updated.upfrontInvoiceRaisedAt).toBeNull();
    // No billing row on file: the gate still confirms and the tax stays unlocked.
    expect(taxLock).toEqual({ outcome: 'no_rule', reason: 'no_billing_details' });
    expect(updated.taxLockedAt).toBeNull();

    // Persisted (not just returned).
    const reloaded = await projectRequestsRepository.findById(created.id);
    expect(reloaded?.clientBillingConfirmedAt).toBeInstanceOf(Date);
    expect(reloaded?.upfrontInvoiceRaisedAt).toBeNull();
  });

  it('is idempotent — a second confirmation preserves the original timestamp', async () => {
    const created = await projectRequestFactory({ status: 'accepted' });

    const { request: first } = await projectRequestsRepository.confirmKickoffGate({
      id: created.id,
      gate: 'client_billing',
    });
    const firstAt = first.clientBillingConfirmedAt;
    expect(firstAt).toBeInstanceOf(Date);

    const { request: second } = await projectRequestsRepository.confirmKickoffGate({
      id: created.id,
      gate: 'client_billing',
    });

    // The first confirmation's timestamp is preserved (records when the gate was
    // FIRST cleared, not the latest click).
    expect(second.clientBillingConfirmedAt?.getTime()).toBe(firstAt?.getTime());
  });

  it('locks GST in the gate’s transaction for an Australian billing country, as a system act', async () => {
    const created = await projectRequestFactory({ status: 'accepted' });
    await seedBillingDetails(created, 'AU');
    const rule = await auDomesticRule();

    const { request, taxLock } = await projectRequestsRepository.confirmKickoffGate({
      id: created.id,
      gate: 'client_billing',
    });

    expect(taxLock).toMatchObject({ outcome: 'locked', ruleId: rule.id, rateBps: 1000 });
    expect(request.taxRateBps).toBe(1000);
    expect(request.taxLabel).toBe('GST');
    expect(request.billingEntityId).toBe(rule.billingEntityId);
    expect(request.taxLockedAt).toBeInstanceOf(Date);
    const audits = await auditRowsFor(created.id, 'project_request.tax_locked');
    expect(audits).toHaveLength(1);
    expect(audits[0]?.actorUserId).toBeNull();
    expect(audits[0]?.metadata).toMatchObject({ source: 'billing_confirmed', rate_bps: 1000 });
  });

  it('reports already_locked on a re-confirm and leaves the lock untouched', async () => {
    const created = await projectRequestFactory({ status: 'accepted' });
    await seedBillingDetails(created, 'AU');
    const { request: first } = await projectRequestsRepository.confirmKickoffGate({
      id: created.id,
      gate: 'client_billing',
    });

    const { request: second, taxLock } = await projectRequestsRepository.confirmKickoffGate({
      id: created.id,
      gate: 'client_billing',
    });

    expect(taxLock).toEqual({ outcome: 'already_locked' });
    expect(second.taxLockedAt?.getTime()).toBe(first.taxLockedAt?.getTime());
    expect(second.taxRuleId).toBe(first.taxRuleId);
    expect(await auditRowsFor(created.id, 'project_request.tax_locked')).toHaveLength(1);
  });

  it('still confirms the gate when no rule applies, leaving the tax unlocked', async () => {
    const created = await projectRequestFactory({ status: 'accepted' });
    await seedBillingDetails(created, 'AU');
    await setRuleEnabled((await auDomesticRule()).id, false);

    const { request, taxLock } = await projectRequestsRepository.confirmKickoffGate({
      id: created.id,
      gate: 'client_billing',
    });

    expect(taxLock).toEqual({ outcome: 'no_rule', reason: 'rule_disabled' });
    expect(request.clientBillingConfirmedAt).toBeInstanceOf(Date);
    const reloaded = await projectRequestsRepository.findById(created.id);
    expect(reloaded?.clientBillingConfirmedAt).toBeInstanceOf(Date);
    expect(reloaded?.taxLockedAt).toBeNull();
    expect(reloaded?.taxRuleId).toBeNull();
    expect(await auditRowsFor(created.id, 'project_request.tax_locked')).toHaveLength(0);
  });

  it('throws InvalidKickoffStateError when status is not accepted, leaving the row unchanged', async () => {
    const created = await projectRequestFactory({ status: 'proposal_submitted' });

    await expect(
      projectRequestsRepository.confirmKickoffGate({ id: created.id, gate: 'client_billing' })
    ).rejects.toBeInstanceOf(InvalidKickoffStateError);

    const reloaded = await projectRequestsRepository.findById(created.id);
    expect(reloaded?.clientBillingConfirmedAt).toBeNull();
    expect(reloaded?.status).toBe('proposal_submitted');
  });

  it('throws for an unknown id', async () => {
    await expect(
      projectRequestsRepository.confirmKickoffGate({ id: randomUUID(), gate: 'client_billing' })
    ).rejects.toThrow();
  });

  it('throws for a soft-deleted request', async () => {
    const created = await projectRequestFactory({ status: 'accepted', deletedAt: new Date() });

    await expect(
      projectRequestsRepository.confirmKickoffGate({ id: created.id, gate: 'client_billing' })
    ).rejects.toThrow();
  });
});

// ── markUpfrontInvoiceRaised ─────────────────────────────────────────

/** The upfront-invoice audit rows for one request (test-local). */
async function invoiceRaisedAuditRows(
  requestId: string
): Promise<(typeof auditEvents.$inferSelect)[]> {
  return db
    .select()
    .from(auditEvents)
    .where(
      and(
        eq(auditEvents.entityId, requestId),
        eq(auditEvents.action, 'project_request.upfront_invoice_raised')
      )
    );
}

describe('projectRequestsRepository.markUpfrontInvoiceRaised', () => {
  /** An accepted request with billing confirmed and the tax locked, plus the staffer raising it. */
  async function seedRaisable(): Promise<{ requestId: string; actorUserId: string }> {
    const created = await projectRequestFactory({
      status: 'accepted',
      clientBillingConfirmedAt: new Date(),
      ...(await seededGstLock()),
    });
    const actor = await userFactory();
    return { requestId: created.id, actorUserId: actor.id };
  }

  const AMOUNT = { amountCents: 522_000, currency: 'aud' };

  it('records when, who, and one audit row with the invoiced amount', async () => {
    const { requestId, actorUserId } = await seedRaisable();

    const result = await projectRequestsRepository.markUpfrontInvoiceRaised({
      id: requestId,
      actorUserId,
      ...AMOUNT,
    });

    expect(result.changed).toBe(true);
    expect(result.request.upfrontInvoiceRaisedAt).toBeInstanceOf(Date);
    expect(result.request.upfrontInvoiceRaisedByUserId).toBe(actorUserId);
    const reloaded = await projectRequestsRepository.findById(requestId);
    expect(reloaded?.upfrontInvoiceRaisedAt).toBeInstanceOf(Date);
    expect(reloaded?.upfrontInvoiceRaisedByUserId).toBe(actorUserId);
    expect(reloaded?.status).toBe('accepted');

    const rows = await invoiceRaisedAuditRows(requestId);
    expect(rows).toHaveLength(1);
    const [row] = rows;
    expect(row?.actorUserId).toBe(actorUserId);
    expect(row?.entityType).toBe('project_request');
    expect(row?.metadata).toEqual({ amount_cents: 522_000, currency: 'aud' });
  });

  it('is a no-op on a repeat raise — first timestamp and actor kept, no second audit row', async () => {
    const { requestId, actorUserId } = await seedRaisable();
    const first = await projectRequestsRepository.markUpfrontInvoiceRaised({
      id: requestId,
      actorUserId,
      ...AMOUNT,
    });
    const otherStaffer = await userFactory();

    const second = await projectRequestsRepository.markUpfrontInvoiceRaised({
      id: requestId,
      actorUserId: otherStaffer.id,
      ...AMOUNT,
    });

    expect(second.changed).toBe(false);
    expect(second.request.upfrontInvoiceRaisedAt?.getTime()).toBe(
      first.request.upfrontInvoiceRaisedAt?.getTime()
    );
    expect(second.request.upfrontInvoiceRaisedByUserId).toBe(actorUserId);
    expect(await invoiceRaisedAuditRows(requestId)).toHaveLength(1);
  });

  it('throws UpfrontInvoiceBeforeBillingError before billing is confirmed, writing nothing', async () => {
    const created = await projectRequestFactory({ status: 'accepted' });
    const actor = await userFactory();

    await expect(
      projectRequestsRepository.markUpfrontInvoiceRaised({
        id: created.id,
        actorUserId: actor.id,
        ...AMOUNT,
      })
    ).rejects.toBeInstanceOf(UpfrontInvoiceBeforeBillingError);

    const reloaded = await projectRequestsRepository.findById(created.id);
    expect(reloaded?.upfrontInvoiceRaisedAt).toBeNull();
    expect(reloaded?.upfrontInvoiceRaisedByUserId).toBeNull();
    expect(await invoiceRaisedAuditRows(created.id)).toHaveLength(0);
  });

  it('throws UpfrontInvoiceBeforeTaxLockError while the tax is unlocked, writing nothing', async () => {
    const created = await projectRequestFactory({
      status: 'accepted',
      clientBillingConfirmedAt: new Date(),
    });
    const actor = await userFactory();

    await expect(
      projectRequestsRepository.markUpfrontInvoiceRaised({
        id: created.id,
        actorUserId: actor.id,
        ...AMOUNT,
      })
    ).rejects.toBeInstanceOf(UpfrontInvoiceBeforeTaxLockError);

    const reloaded = await projectRequestsRepository.findById(created.id);
    expect(reloaded?.upfrontInvoiceRaisedAt).toBeNull();
    expect(reloaded?.upfrontInvoiceRaisedByUserId).toBeNull();
    expect(await invoiceRaisedAuditRows(created.id)).toHaveLength(0);
  });

  it('throws InvalidKickoffStateError when status is not accepted, writing nothing', async () => {
    const created = await projectRequestFactory({
      status: 'kickoff_approved',
      clientBillingConfirmedAt: new Date(),
    });
    const actor = await userFactory();

    await expect(
      projectRequestsRepository.markUpfrontInvoiceRaised({
        id: created.id,
        actorUserId: actor.id,
        ...AMOUNT,
      })
    ).rejects.toBeInstanceOf(InvalidKickoffStateError);

    const reloaded = await projectRequestsRepository.findById(created.id);
    expect(reloaded?.upfrontInvoiceRaisedAt).toBeNull();
    expect(await invoiceRaisedAuditRows(created.id)).toHaveLength(0);
  });

  it('throws for an unknown id', async () => {
    const actor = await userFactory();
    await expect(
      projectRequestsRepository.markUpfrontInvoiceRaised({
        id: randomUUID(),
        actorUserId: actor.id,
        ...AMOUNT,
      })
    ).rejects.toThrow();
  });

  it('the DB refuses a raise timestamp without its actor, and an actor without a timestamp', async () => {
    const { requestId, actorUserId } = await seedRaisable();
    await expectCheckViolation(
      sql`UPDATE project_requests SET upfront_invoice_raised_at = now() WHERE id = ${requestId}`,
      'project_requests_upfront_invoice_raised_pair'
    );
    await expectCheckViolation(
      sql`UPDATE project_requests SET upfront_invoice_raised_by_user_id = ${actorUserId} WHERE id = ${requestId}`,
      'project_requests_upfront_invoice_raised_pair'
    );
  });
});

// ── retryTaxLock (BAL-713) ───────────────────────────────────────────

describe('projectRequestsRepository.retryTaxLock', () => {
  it('locks once the rule is switched back on, naming the staff member', async () => {
    const staff = await userFactory();
    const created = await projectRequestFactory({ status: 'accepted' });
    await seedBillingDetails(created, 'AU');
    const rule = await auDomesticRule();
    await setRuleEnabled(rule.id, false);
    await projectRequestsRepository.confirmKickoffGate({ id: created.id, gate: 'client_billing' });

    const held = await projectRequestsRepository.retryTaxLock({
      requestId: created.id,
      actorUserId: staff.id,
    });
    expect(held.taxLock).toEqual({ outcome: 'no_rule', reason: 'rule_disabled' });
    expect(held.request.taxLockedAt).toBeNull();

    await setRuleEnabled(rule.id, true);
    const { request, taxLock } = await projectRequestsRepository.retryTaxLock({
      requestId: created.id,
      actorUserId: staff.id,
    });

    expect(taxLock).toMatchObject({ outcome: 'locked', ruleId: rule.id, rateBps: 1000 });
    expect(request.taxLockedAt).toBeInstanceOf(Date);
    const audits = await auditRowsFor(created.id, 'project_request.tax_locked');
    expect(audits).toHaveLength(1);
    expect(audits[0]?.actorUserId).toBe(staff.id);
    expect(audits[0]?.metadata).toMatchObject({ source: 'staff_retry' });
  });

  it('returns already_locked for a request whose tax has locked', async () => {
    const staff = await userFactory();
    const created = await projectRequestFactory({
      status: 'accepted',
      clientBillingConfirmedAt: new Date(),
      ...(await seededGstLock()),
    });

    const { taxLock } = await projectRequestsRepository.retryTaxLock({
      requestId: created.id,
      actorUserId: staff.id,
    });

    expect(taxLock).toEqual({ outcome: 'already_locked' });
    expect(await auditRowsFor(created.id, 'project_request.tax_locked')).toHaveLength(0);
  });

  it('throws TaxLockBeforeBillingError while the billing gate is open', async () => {
    const staff = await userFactory();
    const created = await projectRequestFactory({ status: 'accepted' });
    await seedBillingDetails(created, 'AU');

    await expect(
      projectRequestsRepository.retryTaxLock({ requestId: created.id, actorUserId: staff.id })
    ).rejects.toBeInstanceOf(TaxLockBeforeBillingError);
    expect((await projectRequestsRepository.findById(created.id))?.taxLockedAt).toBeNull();
  });

  it('throws InvalidKickoffStateError once the request has moved on', async () => {
    const staff = await userFactory();
    const created = await projectRequestFactory({
      status: 'kickoff_approved',
      clientBillingConfirmedAt: new Date(),
    });
    await seedBillingDetails(created, 'AU');

    await expect(
      projectRequestsRepository.retryTaxLock({ requestId: created.id, actorUserId: staff.id })
    ).rejects.toBeInstanceOf(InvalidKickoffStateError);
    expect((await projectRequestsRepository.findById(created.id))?.taxLockedAt).toBeNull();
  });

  it('throws for an unknown or soft-deleted request', async () => {
    const staff = await userFactory();
    const deleted = await projectRequestFactory({
      status: 'accepted',
      clientBillingConfirmedAt: new Date(),
      deletedAt: new Date(),
    });

    await expect(
      projectRequestsRepository.retryTaxLock({ requestId: randomUUID(), actorUserId: staff.id })
    ).rejects.toThrow('Project request not found');
    await expect(
      projectRequestsRepository.retryTaxLock({ requestId: deleted.id, actorUserId: staff.id })
    ).rejects.toThrow('Project request not found');
  });
});

// ── setDeliveredToAustralia (BAL-713) ────────────────────────────────

describe('projectRequestsRepository.setDeliveredToAustralia', () => {
  const REASON = 'The work is for their Sydney office.';

  it('sets the flag with its actor and one audit row carrying from, to and reason', async () => {
    const staff = await userFactory();
    const created = await projectRequestFactory({ status: 'accepted' });

    const { request, changed } = await projectRequestsRepository.setDeliveredToAustralia({
      requestId: created.id,
      deliveredToAustralia: true,
      actorUserId: staff.id,
      reason: REASON,
    });

    expect(changed).toBe(true);
    expect(request.deliveredToAustralia).toBe(true);
    expect(request.deliveredToAustraliaSetByUserId).toBe(staff.id);
    expect(request.deliveredToAustraliaSetAt).toBeInstanceOf(Date);
    const reloaded = await projectRequestsRepository.findById(created.id);
    expect(reloaded?.deliveredToAustralia).toBe(true);
    const audits = await auditRowsFor(created.id, 'project_request.delivered_to_australia_set');
    expect(audits).toHaveLength(1);
    expect(audits[0]?.actorUserId).toBe(staff.id);
    expect(audits[0]?.entityType).toBe('project_request');
    expect(audits[0]?.metadata).toEqual({ from: false, to: true, reason: REASON });
  });

  it('writes nothing when the value is unchanged', async () => {
    const staff = await userFactory();
    const created = await projectRequestFactory({ status: 'accepted' });

    const { request, changed } = await projectRequestsRepository.setDeliveredToAustralia({
      requestId: created.id,
      deliveredToAustralia: false,
      actorUserId: staff.id,
      reason: REASON,
    });

    expect(changed).toBe(false);
    expect(request.deliveredToAustraliaSetByUserId).toBeNull();
    expect(request.deliveredToAustraliaSetAt).toBeNull();
    expect(
      await auditRowsFor(created.id, 'project_request.delivered_to_australia_set')
    ).toHaveLength(0);
  });

  it('records an untick against the latest actor, keeping the actor and timestamp set', async () => {
    const first = await userFactory();
    const second = await userFactory();
    const created = await projectRequestFactory({ status: 'accepted' });
    await projectRequestsRepository.setDeliveredToAustralia({
      requestId: created.id,
      deliveredToAustralia: true,
      actorUserId: first.id,
      reason: REASON,
    });

    const { request, changed } = await projectRequestsRepository.setDeliveredToAustralia({
      requestId: created.id,
      deliveredToAustralia: false,
      actorUserId: second.id,
      reason: 'Their Sydney office closed.',
    });

    expect(changed).toBe(true);
    expect(request.deliveredToAustralia).toBe(false);
    expect(request.deliveredToAustraliaSetByUserId).toBe(second.id);
    expect(request.deliveredToAustraliaSetAt).toBeInstanceOf(Date);
    const audits = await auditRowsFor(created.id, 'project_request.delivered_to_australia_set');
    expect(audits.map((row) => row.metadata)).toEqual(
      expect.arrayContaining([
        { from: true, to: false, reason: 'Their Sydney office closed.' },
        { from: false, to: true, reason: REASON },
      ])
    );
  });

  it('throws TaxAlreadyLockedError once the tax has locked, writing nothing', async () => {
    const staff = await userFactory();
    const created = await projectRequestFactory({
      status: 'accepted',
      clientBillingConfirmedAt: new Date(),
      ...(await seededGstLock()),
    });

    await expect(
      projectRequestsRepository.setDeliveredToAustralia({
        requestId: created.id,
        deliveredToAustralia: true,
        actorUserId: staff.id,
        reason: REASON,
      })
    ).rejects.toBeInstanceOf(TaxAlreadyLockedError);
    expect((await projectRequestsRepository.findById(created.id))?.deliveredToAustralia).toBe(
      false
    );
  });

  it('throws InvalidKickoffStateError on a request that is not accepted', async () => {
    const staff = await userFactory();
    const created = await projectRequestFactory({ status: 'proposal_submitted' });

    await expect(
      projectRequestsRepository.setDeliveredToAustralia({
        requestId: created.id,
        deliveredToAustralia: true,
        actorUserId: staff.id,
        reason: REASON,
      })
    ).rejects.toBeInstanceOf(InvalidKickoffStateError);
  });

  it('throws for an unknown request', async () => {
    const staff = await userFactory();
    await expect(
      projectRequestsRepository.setDeliveredToAustralia({
        requestId: randomUUID(),
        deliveredToAustralia: true,
        actorUserId: staff.id,
        reason: REASON,
      })
    ).rejects.toThrow('Project request not found');
  });

  it('feeds the lock: an overseas client flagged before confirming is billed GST', async () => {
    const staff = await userFactory();
    const created = await projectRequestFactory({ status: 'accepted' });
    await seedBillingDetails(created, 'US');
    await projectRequestsRepository.setDeliveredToAustralia({
      requestId: created.id,
      deliveredToAustralia: true,
      actorUserId: staff.id,
      reason: REASON,
    });

    const { taxLock } = await projectRequestsRepository.confirmKickoffGate({
      id: created.id,
      gate: 'client_billing',
    });

    expect(taxLock).toMatchObject({
      outcome: 'locked',
      rateBps: 1000,
      label: 'GST',
      deliveredToAustralia: true,
    });
  });
});

// ── listTaxLockBlockedForAlerts (BAL-713) ────────────────────────────

describe('projectRequestsRepository.listTaxLockBlockedForAlerts', () => {
  it('lists accepted, confirmed, unlocked, live requests oldest confirmation first', async () => {
    const older = await projectRequestFactory({
      status: 'accepted',
      title: 'Older held request',
      clientBillingConfirmedAt: new Date('2026-12-01T00:00:00.000Z'),
    });
    await seedBillingDetails(older, 'NZ');
    const newer = await projectRequestFactory({
      status: 'accepted',
      clientBillingConfirmedAt: new Date('2026-12-02T00:00:00.000Z'),
    });
    const gateOpen = await projectRequestFactory({ status: 'accepted' });
    const locked = await projectRequestFactory({
      status: 'accepted',
      clientBillingConfirmedAt: new Date(),
      ...(await seededGstLock()),
    });
    const approved = await projectRequestFactory({
      status: 'kickoff_approved',
      clientBillingConfirmedAt: new Date(),
    });
    const deleted = await projectRequestFactory({
      status: 'accepted',
      clientBillingConfirmedAt: new Date(),
      deletedAt: new Date(),
    });
    const excluded = [gateOpen, locked, approved, deleted];

    const rows = await projectRequestsRepository.listTaxLockBlockedForAlerts(100);
    const ids = new Set([older.id, newer.id, ...excluded.map((row) => row.id)]);
    const mine = rows.filter((row) => ids.has(row.requestId));

    expect(mine).toEqual([
      {
        requestId: older.id,
        title: 'Older held request',
        companyName: 'Acme Co',
        billingCountryCode: 'NZ',
        clientBillingConfirmedAt: new Date('2026-12-01T00:00:00.000Z'),
      },
      {
        requestId: newer.id,
        title: newer.title,
        companyName: 'Acme Co',
        billingCountryCode: null,
        clientBillingConfirmedAt: new Date('2026-12-02T00:00:00.000Z'),
      },
    ]);
  });

  it('honours the limit', async () => {
    await projectRequestFactory({ status: 'accepted', clientBillingConfirmedAt: new Date() });
    await projectRequestFactory({ status: 'accepted', clientBillingConfirmedAt: new Date() });

    expect(await projectRequestsRepository.listTaxLockBlockedForAlerts(1)).toHaveLength(1);
  });
});

// ── updateBaloFeeBps ─────────────────────────────────────────────────

/** The Balo-fee-override audit rows for one request (test-local). */
async function feeOverrideAuditRows(
  requestId: string
): Promise<(typeof auditEvents.$inferSelect)[]> {
  return db
    .select()
    .from(auditEvents)
    .where(
      and(
        eq(auditEvents.entityId, requestId),
        eq(auditEvents.action, 'project_request.balo_fee_overridden')
      )
    );
}

describe('projectRequestsRepository.updateBaloFeeBps', () => {
  it('re-stamps the fee, returns changed:true, and writes exactly one audit row in the same tx', async () => {
    const actor = await userFactory();
    const created = await projectRequestFactory({ baloFeeBps: 2500 });

    const result = await projectRequestsRepository.updateBaloFeeBps({
      requestId: created.id,
      newBps: 1750,
      actorUserId: actor.id,
    });

    expect(result).toEqual({ previousBps: 2500, newBps: 1750, changed: true });

    // Persisted (not just returned).
    const reloaded = await projectRequestsRepository.findById(created.id);
    expect(reloaded?.baloFeeBps).toBe(1750);

    // Exactly one audit row, committed in the SAME transaction as the update.
    const audits = await feeOverrideAuditRows(created.id);
    expect(audits).toHaveLength(1);
    const [audit] = audits;
    if (audit === undefined) throw new Error('expected an audit row');
    expect(audit.action).toBe('project_request.balo_fee_overridden');
    expect(audit.entityType).toBe('project_request');
    expect(audit.entityId).toBe(created.id);
    expect(audit.actorUserId).toBe(actor.id);
    expect(audit.metadata).toEqual({ previous_bps: 2500, new_bps: 1750 });
  });

  it('is a no-op when newBps equals the current value — changed:false, no update, no audit row', async () => {
    const actor = await userFactory();
    const created = await projectRequestFactory({ baloFeeBps: 2500 });

    const result = await projectRequestsRepository.updateBaloFeeBps({
      requestId: created.id,
      newBps: 2500,
      actorUserId: actor.id,
    });

    expect(result).toEqual({ previousBps: 2500, newBps: 2500, changed: false });

    // Row unchanged.
    const reloaded = await projectRequestsRepository.findById(created.id);
    expect(reloaded?.baloFeeBps).toBe(2500);

    // No audit row written for the override action.
    await expect(feeOverrideAuditRows(created.id)).resolves.toHaveLength(0);
  });

  it('throws for an unknown id', async () => {
    const actor = await userFactory();

    await expect(
      projectRequestsRepository.updateBaloFeeBps({
        requestId: randomUUID(),
        newBps: 1750,
        actorUserId: actor.id,
      })
    ).rejects.toThrow();
  });

  it('throws for a soft-deleted request, leaving nothing written', async () => {
    const actor = await userFactory();
    const created = await projectRequestFactory({ baloFeeBps: 2500, deletedAt: new Date() });

    await expect(
      projectRequestsRepository.updateBaloFeeBps({
        requestId: created.id,
        newBps: 1750,
        actorUserId: actor.id,
      })
    ).rejects.toThrow();

    await expect(feeOverrideAuditRows(created.id)).resolves.toHaveLength(0);
  });
});

/**
 * BAL-541 — the Balo-owner assignment. Every audit assertion here is KEY-BY-KEY on purpose:
 * `audit_events` is append-only (no `updated_at`, no backfill), so a wrong metadata shape is
 * unrecoverable and a `toMatchObject` would let an extra key through unnoticed.
 */
async function ownerAssignedAuditRows(
  requestId: string
): Promise<(typeof auditEvents.$inferSelect)[]> {
  return db
    .select()
    .from(auditEvents)
    .where(
      and(
        eq(auditEvents.entityId, requestId),
        eq(auditEvents.action, 'project_request.owner_assigned')
      )
    );
}

/** A live Balo staffer, eligible to be named a request's owner. */
async function staffUser(platformRole: 'admin' | 'super_admin' = 'admin') {
  return userFactory({ platformRole });
}

describe('projectRequestsRepository.assignOwner', () => {
  it('names an owner, returns the previous value, and writes exactly one audit row', async () => {
    const actor = await staffUser();
    const owner = await staffUser();
    const created = await projectRequestFactory();

    const result = await projectRequestsRepository.assignOwner({
      requestId: created.id,
      ownerUserId: owner.id,
      actorUserId: actor.id,
    });

    expect(result.outcome).toBe('assigned');
    if (result.outcome !== 'assigned') throw new Error('expected assigned');
    expect(result.previousOwnerUserId).toBeNull();
    expect(result.ownerUserId).toBe(owner.id);

    const reloaded = await projectRequestsRepository.findByIdWithRelations(created.id);
    expect(reloaded?.baloOwnerUserId).toBe(owner.id);

    const audits = await ownerAssignedAuditRows(created.id);
    expect(audits).toHaveLength(1);
    const [audit] = audits;
    if (audit === undefined) throw new Error('expected an audit row');
    expect(audit.id).toBe(result.auditId);
    expect(audit.actorUserId).toBe(actor.id);
    expect(audit.entityType).toBe('project_request');
    expect(audit.entityId).toBe(created.id);
    // KEY-BY-KEY, camelCase, USER IDS ONLY — no names, no roles.
    expect(audit.metadata).toEqual({ from: null, to: owner.id });
  });

  it('does NOT bump updated_at — internal staffing is not request activity', async () => {
    // `updated_at` is the admin stall signal (`requestRecencyAt` folds it; `adminStallDays`
    // reads the fold). On pre-fix source the `timestamps` helper's `$onUpdateFn` stamps a
    // fresh value on every `.update()`, so this equality is the revert-proof for the fix.
    const actor = await staffUser();
    const owner = await staffUser();
    const created = await projectRequestFactory();

    const [before] = await db
      .select({ updatedAt: projectRequests.updatedAt })
      .from(projectRequests)
      .where(eq(projectRequests.id, created.id));
    if (before === undefined) throw new Error('expected the request row');

    const result = await projectRequestsRepository.assignOwner({
      requestId: created.id,
      ownerUserId: owner.id,
      actorUserId: actor.id,
    });
    expect(result.outcome).toBe('assigned');

    const [after] = await db
      .select({ updatedAt: projectRequests.updatedAt })
      .from(projectRequests)
      .where(eq(projectRequests.id, created.id));
    if (after === undefined) throw new Error('expected the request row');
    expect(after.updatedAt.getTime()).toBe(before.updatedAt.getTime());
  });

  it('records both endpoints on a reassignment', async () => {
    const actor = await staffUser();
    const first = await staffUser();
    const second = await staffUser('super_admin');
    const created = await projectRequestFactory({ baloOwnerUserId: first.id });

    const result = await projectRequestsRepository.assignOwner({
      requestId: created.id,
      ownerUserId: second.id,
      actorUserId: actor.id,
    });

    expect(result).toMatchObject({
      outcome: 'assigned',
      previousOwnerUserId: first.id,
      ownerUserId: second.id,
    });

    const audits = await ownerAssignedAuditRows(created.id);
    expect(audits).toHaveLength(1);
    expect(audits[0]?.metadata).toEqual({ from: first.id, to: second.id });
  });

  it('clears the owner as the SAME act — audited with to:null', async () => {
    const actor = await staffUser();
    const owner = await staffUser();
    const created = await projectRequestFactory({ baloOwnerUserId: owner.id });

    const result = await projectRequestsRepository.assignOwner({
      requestId: created.id,
      ownerUserId: null,
      actorUserId: actor.id,
    });

    expect(result).toMatchObject({
      outcome: 'assigned',
      previousOwnerUserId: owner.id,
      ownerUserId: null,
    });

    const reloaded = await projectRequestsRepository.findByIdWithRelations(created.id);
    expect(reloaded?.baloOwnerUserId).toBeNull();

    const audits = await ownerAssignedAuditRows(created.id);
    expect(audits).toHaveLength(1);
    expect(audits[0]?.metadata).toEqual({ from: owner.id, to: null });
  });

  it('is a no-op when the candidate already owns the request — no update, no audit row', async () => {
    const actor = await staffUser();
    const owner = await staffUser();
    const created = await projectRequestFactory({ baloOwnerUserId: owner.id });

    const before = await ownerAssignedAuditRows(created.id);

    const result = await projectRequestsRepository.assignOwner({
      requestId: created.id,
      ownerUserId: owner.id,
      actorUserId: actor.id,
    });

    expect(result).toEqual({ outcome: 'unchanged', ownerUserId: owner.id });

    const after = await ownerAssignedAuditRows(created.id);
    expect(after).toHaveLength(before.length);

    const reloaded = await projectRequestsRepository.findByIdWithRelations(created.id);
    expect(reloaded?.baloOwnerUserId).toBe(owner.id);
  });

  it('is a no-op when clearing an already-unassigned request', async () => {
    const actor = await staffUser();
    const created = await projectRequestFactory();

    const result = await projectRequestsRepository.assignOwner({
      requestId: created.id,
      ownerUserId: null,
      actorUserId: actor.id,
    });

    expect(result).toEqual({ outcome: 'unchanged', ownerUserId: null });
    await expect(ownerAssignedAuditRows(created.id)).resolves.toHaveLength(0);
  });

  it('refuses a candidate who is not Balo staff, writing nothing', async () => {
    const actor = await staffUser();
    // `platformRole` defaults to `user` — an ordinary marketplace user.
    const outsider = await userFactory();
    const created = await projectRequestFactory();

    const result = await projectRequestsRepository.assignOwner({
      requestId: created.id,
      ownerUserId: outsider.id,
      actorUserId: actor.id,
    });

    expect(result).toEqual({ outcome: 'not_staff', candidateUserId: outsider.id });

    const reloaded = await projectRequestsRepository.findByIdWithRelations(created.id);
    expect(reloaded?.baloOwnerUserId).toBeNull();
    await expect(ownerAssignedAuditRows(created.id)).resolves.toHaveLength(0);
  });

  it('refuses a soft-deleted candidate as owner_not_found', async () => {
    const actor = await staffUser();
    const departed = await userFactory({ platformRole: 'admin', deletedAt: new Date() });
    const created = await projectRequestFactory();

    const result = await projectRequestsRepository.assignOwner({
      requestId: created.id,
      ownerUserId: departed.id,
      actorUserId: actor.id,
    });

    expect(result).toEqual({ outcome: 'owner_not_found', candidateUserId: departed.id });
    await expect(ownerAssignedAuditRows(created.id)).resolves.toHaveLength(0);
  });

  it('refuses an unknown candidate id as owner_not_found', async () => {
    const actor = await staffUser();
    const created = await projectRequestFactory();
    const ghost = randomUUID();

    const result = await projectRequestsRepository.assignOwner({
      requestId: created.id,
      ownerUserId: ghost,
      actorUserId: actor.id,
    });

    expect(result).toEqual({ outcome: 'owner_not_found', candidateUserId: ghost });
  });

  /**
   * The read side NEVER re-filters on role (BAL-541 / D7). Eligibility is checked once, at
   * assignment; demoting the owner afterwards must not erase who was responsible.
   */
  it('keeps a DEMOTED owner readable on the request', async () => {
    const actor = await staffUser();
    const owner = await staffUser();
    const created = await projectRequestFactory();

    await projectRequestsRepository.assignOwner({
      requestId: created.id,
      ownerUserId: owner.id,
      actorUserId: actor.id,
    });

    await db.update(users).set({ platformRole: 'user' }).where(eq(users.id, owner.id));

    const reloaded = await projectRequestsRepository.findByIdWithRelations(created.id);
    expect(reloaded?.baloOwnerUserId).toBe(owner.id);
  });

  it('throws for an unknown request id', async () => {
    const actor = await staffUser();
    const owner = await staffUser();

    await expect(
      projectRequestsRepository.assignOwner({
        requestId: randomUUID(),
        ownerUserId: owner.id,
        actorUserId: actor.id,
      })
    ).rejects.toThrow();
  });

  it('throws for a soft-deleted request, leaving nothing written', async () => {
    const actor = await staffUser();
    const owner = await staffUser();
    const created = await projectRequestFactory({ deletedAt: new Date() });

    await expect(
      projectRequestsRepository.assignOwner({
        requestId: created.id,
        ownerUserId: owner.id,
        actorUserId: actor.id,
      })
    ).rejects.toThrow();

    await expect(ownerAssignedAuditRows(created.id)).resolves.toHaveLength(0);
  });
});

describe('projectRequestsRepository.countOpenCreatedBy (BAL-690)', () => {
  it('derives the open statuses from the transition map: everything that can still close', () => {
    expect([...OPEN_REQUEST_STATUSES].sort((a, b) => a.localeCompare(b))).toEqual(
      [
        'draft',
        'requested',
        'exploratory_meeting_requested',
        'experts_invited',
        'eoi_submitted',
        'proposal_requested',
        'proposal_submitted',
      ].sort((a, b) => a.localeCompare(b))
    );
  });

  it("counts only the creator's live, open requests of the company", async () => {
    const company = await companyFactory();
    const otherCompany = await companyFactory();
    const creator = await userFactory();
    const otherCreator = await userFactory();
    const mine = { companyId: company.id, createdByUserId: creator.id };

    await projectRequestFactory({ ...mine, status: 'draft' });
    await projectRequestFactory({ ...mine, status: 'requested' });
    await projectRequestFactory({ ...mine, status: 'proposal_submitted' });
    await projectRequestFactory({ ...mine, status: 'closed' });
    await projectRequestFactory({ ...mine, status: 'accepted' });
    await projectRequestFactory({ ...mine, status: 'kickoff_approved' });
    await projectRequestFactory({ ...mine, status: 'requested', deletedAt: new Date() });
    await projectRequestFactory({
      companyId: company.id,
      createdByUserId: otherCreator.id,
      status: 'requested',
    });
    await projectRequestFactory({
      companyId: otherCompany.id,
      createdByUserId: creator.id,
      status: 'requested',
    });

    await expect(projectRequestsRepository.countOpenCreatedBy(mine)).resolves.toBe(3);
  });

  it('is 0 when the person created none', async () => {
    const company = await companyFactory();
    const creator = await userFactory();

    await expect(
      projectRequestsRepository.countOpenCreatedBy({
        companyId: company.id,
        createdByUserId: creator.id,
      })
    ).resolves.toBe(0);
  });
});
