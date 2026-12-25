import { describe, it, expect, vi } from 'vitest';
import { and, eq, isNull, sql } from 'drizzle-orm';
import { db } from '../../client';
import {
  auditEvents,
  billingEntities,
  companies,
  companyBillingDetails,
  projectRequests,
  taxRules,
  type ProjectRequest,
} from '../../schema';
import {
  projectRequestFactory,
  proposalFactory,
  requestExpertRelationshipFactory,
  userFactory,
} from '../../test/factories';
import { expectCheckViolation } from '../../test/helpers/expect-check-violation';
import { billingConfigRepository } from '../billing-config';
import { lockRequestTaxTx, type KickoffTaxLockSource } from './lock-request-tax-tx';

/** The live seeded (migration 0146) Balo AU id. */
async function auEntityId(): Promise<string> {
  const [row] = await db
    .select({ id: billingEntities.id })
    .from(billingEntities)
    .where(and(eq(billingEntities.code, 'AU'), isNull(billingEntities.deletedAt)));
  if (row === undefined) throw new Error('seeded Balo AU missing');
  return row.id;
}

/** The live seeded Balo AU rule for a client scope (both AU rules are tax-id `any`). */
async function auRuleId(scope: 'domestic' | 'foreign'): Promise<string> {
  const entityId = await auEntityId();
  const [row] = await db
    .select({ id: taxRules.id })
    .from(taxRules)
    .where(
      and(
        eq(taxRules.billingEntityId, entityId),
        eq(taxRules.clientScope, scope),
        isNull(taxRules.deletedAt)
      )
    );
  if (row === undefined) throw new Error(`seeded Balo AU ${scope} rule missing`);
  return row.id;
}

/** An accepted, billing-confirmed request whose company has billing details in `countryCode`. */
async function seedRequest(input: {
  billingCountry: string | null;
  companyCountry?: string | null;
  taxId?: string | null;
  deliveredToAustralia?: boolean;
  /** When the billing row was last written; defaults to now, i.e. given at the gate. */
  billingUpdatedAt?: Date;
}): Promise<ProjectRequest> {
  const request = await projectRequestFactory({
    status: 'accepted',
    clientBillingConfirmedAt: new Date(),
    deliveredToAustralia: input.deliveredToAustralia ?? false,
  });
  if (input.companyCountry !== undefined) {
    await db
      .update(companies)
      .set({ countryCode: input.companyCountry })
      .where(eq(companies.id, request.companyId));
  }
  if (input.billingCountry !== null) {
    await db.insert(companyBillingDetails).values({
      companyId: request.companyId,
      legalName: 'Acme Legal Pty Ltd',
      countryCode: input.billingCountry,
      taxId: input.taxId ?? null,
      billingEmail: 'billing@acme.test',
      submittedByUserId: request.createdByUserId,
      ...(input.billingUpdatedAt === undefined
        ? {}
        : { createdAt: input.billingUpdatedAt, updatedAt: input.billingUpdatedAt }),
    });
  }
  return request;
}

/** Turns the company's flag on; `setAt` is when staff did it, null when no time is recorded. */
async function setCompanyDeliveredToAustralia(
  companyId: string,
  setAt: Date | null = null
): Promise<void> {
  await db
    .update(companies)
    .set({ deliveredToAustralia: true, deliveredToAustraliaSetAt: setAt })
    .where(eq(companies.id, companyId));
}

/** Records the proposal the client accepted on `request`, at `acceptedAt`. */
async function acceptProposal(request: ProjectRequest, acceptedAt: Date): Promise<void> {
  if (request.expertProfileId === null) throw new Error('seeded request has no expert');
  const relationship = await requestExpertRelationshipFactory({
    projectRequestId: request.id,
    expertProfileId: request.expertProfileId,
    values: { status: 'proposal_submitted' },
  });
  await proposalFactory({ relationship, values: { status: 'accepted', acceptedAt } });
}

const DAY_MS = 86_400_000;

/** Runs the lock core the way the repositories do: on a transaction, with the row locked. */
async function lockOnTx(
  requestId: string,
  input: { actorUserId: string | null; source: KickoffTaxLockSource } = {
    actorUserId: null,
    source: 'billing_confirmed',
  }
): ReturnType<typeof lockRequestTaxTx> {
  return db.transaction(async (tx) => {
    const [current] = await tx
      .select()
      .from(projectRequests)
      .where(eq(projectRequests.id, requestId))
      .for('update');
    if (current === undefined) throw new Error('seeded request vanished');
    return lockRequestTaxTx(tx, current, input);
  });
}

async function reload(requestId: string): Promise<ProjectRequest> {
  const [row] = await db.select().from(projectRequests).where(eq(projectRequests.id, requestId));
  if (row === undefined) throw new Error('seeded request vanished');
  return row;
}

async function taxLockedAudits(requestId: string): Promise<(typeof auditEvents.$inferSelect)[]> {
  return db
    .select()
    .from(auditEvents)
    .where(
      and(eq(auditEvents.entityId, requestId), eq(auditEvents.action, 'project_request.tax_locked'))
    );
}

async function disableRule(ruleId: string): Promise<void> {
  await db.update(taxRules).set({ enabled: false }).where(eq(taxRules.id, ruleId));
}

/** Every lock column, for "nothing was written" assertions. */
function lockColumns(row: ProjectRequest): Record<string, unknown> {
  return {
    billingEntityId: row.billingEntityId,
    taxRuleId: row.taxRuleId,
    taxRateBps: row.taxRateBps,
    taxLabel: row.taxLabel,
    taxNote: row.taxNote,
    taxCountryCode: row.taxCountryCode,
    taxLockedAt: row.taxLockedAt,
    taxPreviewDiffered: row.taxPreviewDiffered,
    taxPreviewRateBps: row.taxPreviewRateBps,
  };
}

const UNLOCKED = {
  billingEntityId: null,
  taxRuleId: null,
  taxRateBps: null,
  taxLabel: null,
  taxNote: null,
  taxCountryCode: null,
  taxLockedAt: null,
  taxPreviewDiffered: false,
  taxPreviewRateBps: null,
};

describe('lockRequestTaxTx — a rule applies', () => {
  it('locks GST for an Australian client and writes one tax_locked audit row', async () => {
    const staff = await userFactory();
    const request = await seedRequest({ billingCountry: 'AU', companyCountry: 'AU' });

    const { request: locked, taxLock } = await lockOnTx(request.id, {
      actorUserId: staff.id,
      source: 'staff_retry',
    });

    const ruleId = await auRuleId('domestic');
    expect(taxLock).toEqual({
      outcome: 'locked',
      billingEntityCode: 'AU',
      ruleId,
      rateBps: 1000,
      label: 'GST',
      previewDiffered: false,
      deliveredToAustralia: false,
      deliveredToAustraliaSource: 'none',
    });
    const reloaded = await reload(request.id);
    expect(locked).toEqual(reloaded);
    expect(lockColumns(reloaded)).toEqual({
      billingEntityId: await auEntityId(),
      taxRuleId: ruleId,
      taxRateBps: 1000,
      taxLabel: 'GST',
      taxNote: null,
      taxCountryCode: 'AU',
      taxLockedAt: expect.any(Date),
      taxPreviewDiffered: false,
      taxPreviewRateBps: 1000,
    });

    const audits = await taxLockedAudits(request.id);
    expect(audits).toHaveLength(1);
    expect(audits[0]?.actorUserId).toBe(staff.id);
    expect(audits[0]?.entityType).toBe('project_request');
    expect(audits[0]?.metadata).toEqual({
      billing_entity_code: 'AU',
      rule_id: ruleId,
      rate_bps: 1000,
      label: 'GST',
      country_code: 'AU',
      preview_differed: false,
      preview_rate_bps: 1000,
      delivered_to_australia: false,
      delivered_to_australia_source: 'none',
      source: 'staff_retry',
    });
  });

  it('locks the GST-free export rule, with its note, for an overseas client', async () => {
    const request = await seedRequest({ billingCountry: 'nz' });

    const { taxLock } = await lockOnTx(request.id);

    expect(taxLock).toMatchObject({ outcome: 'locked', rateBps: 0, label: 'None' });
    const reloaded = await reload(request.id);
    expect(reloaded.taxRuleId).toBe(await auRuleId('foreign'));
    expect(reloaded.taxNote).toBe('GST-free: export of services');
    // The normalised billing country, as the rule was resolved for it.
    expect(reloaded.taxCountryCode).toBe('NZ');
  });

  it('bills an overseas client GST when the work is delivered to a team in Australia', async () => {
    const request = await seedRequest({ billingCountry: 'US', deliveredToAustralia: true });

    const { taxLock } = await lockOnTx(request.id);

    expect(taxLock).toMatchObject({
      outcome: 'locked',
      ruleId: await auRuleId('domestic'),
      rateBps: 1000,
      label: 'GST',
      deliveredToAustralia: true,
      deliveredToAustraliaSource: 'request',
    });
    const [audit] = await taxLockedAudits(request.id);
    expect(audit?.metadata).toMatchObject({ country_code: 'US', delivered_to_australia: true });
  });

  it('bills GST from the company’s flag, leaving the request’s own flag off', async () => {
    const request = await seedRequest({ billingCountry: 'US' });
    await setCompanyDeliveredToAustralia(request.companyId);

    const { taxLock } = await lockOnTx(request.id);

    expect(taxLock).toMatchObject({
      outcome: 'locked',
      ruleId: await auRuleId('domestic'),
      rateBps: 1000,
      deliveredToAustralia: true,
      deliveredToAustraliaSource: 'company',
    });
    expect((await reload(request.id)).deliveredToAustralia).toBe(false);
    const [audit] = await taxLockedAudits(request.id);
    expect(audit?.metadata).toMatchObject({
      delivered_to_australia: true,
      delivered_to_australia_source: 'company',
    });
  });

  it('names the request as the source when both flags are on', async () => {
    const request = await seedRequest({ billingCountry: 'US', deliveredToAustralia: true });
    await setCompanyDeliveredToAustralia(request.companyId);

    const { taxLock } = await lockOnTx(request.id);

    expect(taxLock).toMatchObject({ outcome: 'locked', deliveredToAustraliaSource: 'request' });
    const [audit] = await taxLockedAudits(request.id);
    expect(audit?.metadata).toMatchObject({ delivered_to_australia_source: 'request' });
  });

  it('reads the tax config on the caller’s transaction, never the base client', async () => {
    // The harness runs every statement on one connection, so a read on the base `db` would see
    // the same rows. Pinning the executor is what makes that regression visible.
    const request = await seedRequest({ billingCountry: 'AU' });
    const spy = vi.spyOn(billingConfigRepository, 'loadConfig');

    await lockOnTx(request.id);

    const [call] = spy.mock.calls;
    spy.mockRestore();
    expect(call?.[0]).toBeDefined();
    expect(call?.[0]).not.toBe(db);
  });
});

describe('lockRequestTaxTx — preview comparison (X2)', () => {
  it('flags a company in Australia billed from New Zealand, keeping the old rate', async () => {
    const request = await seedRequest({ billingCountry: 'NZ', companyCountry: 'AU' });

    const { taxLock } = await lockOnTx(request.id);

    expect(taxLock).toMatchObject({ outcome: 'locked', rateBps: 0, previewDiffered: true });
    const reloaded = await reload(request.id);
    expect(reloaded.taxRateBps).toBe(0);
    expect(reloaded.taxPreviewDiffered).toBe(true);
    expect(reloaded.taxPreviewRateBps).toBe(1000);
    const [audit] = await taxLockedAudits(request.id);
    expect(audit?.metadata).toMatchObject({ preview_differed: true, preview_rate_bps: 1000 });
  });

  it('does not flag a move between two GST-free countries (US company, CA billing)', async () => {
    const request = await seedRequest({ billingCountry: 'CA', companyCountry: 'US' });

    const { taxLock } = await lockOnTx(request.id);

    expect(taxLock).toMatchObject({ outcome: 'locked', previewDiffered: false });
    const reloaded = await reload(request.id);
    expect(reloaded.taxPreviewDiffered).toBe(false);
    expect(reloaded.taxPreviewRateBps).toBe(0);
  });

  it('does not flag a company with no country when the locked rate is 0%', async () => {
    const request = await seedRequest({ billingCountry: 'NZ', companyCountry: null });

    const { taxLock } = await lockOnTx(request.id);

    expect(taxLock).toMatchObject({ outcome: 'locked', rateBps: 0, previewDiffered: false });
    const reloaded = await reload(request.id);
    expect(reloaded.taxPreviewDiffered).toBe(false);
    expect(reloaded.taxPreviewRateBps).toBe(0);
  });

  it('flags a company with no country when the locked rate charges tax', async () => {
    const request = await seedRequest({ billingCountry: 'AU', companyCountry: null });

    const { taxLock } = await lockOnTx(request.id);

    expect(taxLock).toMatchObject({ outcome: 'locked', rateBps: 1000, previewDiffered: true });
    const reloaded = await reload(request.id);
    expect(reloaded.taxPreviewDiffered).toBe(true);
    expect(reloaded.taxPreviewRateBps).toBe(0);
  });

  it('flags a preview that had no rule, with no old rate', async () => {
    await disableRule(await auRuleId('domestic'));
    const request = await seedRequest({ billingCountry: 'NZ', companyCountry: 'AU' });

    const { taxLock } = await lockOnTx(request.id);

    expect(taxLock).toMatchObject({ outcome: 'locked', rateBps: 0, previewDiffered: true });
    const reloaded = await reload(request.id);
    expect(reloaded.taxPreviewDiffered).toBe(true);
    expect(reloaded.taxPreviewRateBps).toBeNull();
  });
});

describe('lockRequestTaxTx — preview comparison for a repeat company', () => {
  it('rebuilds the preview from billing details that predate acceptance, so nothing is flagged', async () => {
    const request = await seedRequest({
      billingCountry: 'NZ',
      companyCountry: 'AU',
      billingUpdatedAt: new Date(Date.now() - 2 * DAY_MS),
    });
    await acceptProposal(request, new Date(Date.now() - DAY_MS));

    const { taxLock } = await lockOnTx(request.id);

    expect(taxLock).toMatchObject({ outcome: 'locked', rateBps: 0, previewDiffered: false });
    const reloaded = await reload(request.id);
    expect(reloaded.taxPreviewDiffered).toBe(false);
    // The client saw New Zealand's GST-free line, not the company country's 10%.
    expect(reloaded.taxPreviewRateBps).toBe(0);
    const [audit] = await taxLockedAudits(request.id);
    expect(audit?.metadata).toMatchObject({ preview_differed: false, preview_rate_bps: 0 });
  });

  it('still flags the change when staff mark the work as delivered to Australia', async () => {
    const request = await seedRequest({
      billingCountry: 'US',
      deliveredToAustralia: true,
      billingUpdatedAt: new Date(Date.now() - 2 * DAY_MS),
    });
    await acceptProposal(request, new Date(Date.now() - DAY_MS));

    const { taxLock } = await lockOnTx(request.id);

    expect(taxLock).toMatchObject({ outcome: 'locked', rateBps: 1000, previewDiffered: true });
    expect((await reload(request.id)).taxPreviewRateBps).toBe(0);
  });

  it.each([
    { when: 'before', setDaysAgo: 2, previewDiffered: false, previewRateBps: 1000 },
    { when: 'after', setDaysAgo: 0, previewDiffered: true, previewRateBps: 0 },
  ])(
    'counts the company’s flag in the preview only when it was set before acceptance: $when',
    async ({ setDaysAgo, previewDiffered, previewRateBps }) => {
      const request = await seedRequest({
        billingCountry: 'US',
        billingUpdatedAt: new Date(Date.now() - 3 * DAY_MS),
      });
      await setCompanyDeliveredToAustralia(
        request.companyId,
        new Date(Date.now() - setDaysAgo * DAY_MS)
      );
      await acceptProposal(request, new Date(Date.now() - DAY_MS));

      const { taxLock } = await lockOnTx(request.id);

      expect(taxLock).toMatchObject({ outcome: 'locked', rateBps: 1000, previewDiffered });
      expect((await reload(request.id)).taxPreviewRateBps).toBe(previewRateBps);
      const [audit] = await taxLockedAudits(request.id);
      expect(audit?.metadata).toMatchObject({
        preview_differed: previewDiffered,
        preview_rate_bps: previewRateBps,
      });
    }
  );

  it('counts a company flag with no recorded set time as seen by the client', async () => {
    const request = await seedRequest({
      billingCountry: 'US',
      billingUpdatedAt: new Date(Date.now() - 2 * DAY_MS),
    });
    await setCompanyDeliveredToAustralia(request.companyId);
    await acceptProposal(request, new Date(Date.now() - DAY_MS));

    const { taxLock } = await lockOnTx(request.id);

    expect(taxLock).toMatchObject({ outcome: 'locked', rateBps: 1000, previewDiffered: false });
    expect((await reload(request.id)).taxPreviewRateBps).toBe(1000);
  });

  it('falls back to the company country when billing was edited after acceptance', async () => {
    const request = await seedRequest({ billingCountry: 'NZ', companyCountry: 'AU' });
    await acceptProposal(request, new Date(Date.now() - DAY_MS));

    const { taxLock } = await lockOnTx(request.id);

    expect(taxLock).toMatchObject({ outcome: 'locked', rateBps: 0, previewDiffered: true });
    expect((await reload(request.id)).taxPreviewRateBps).toBe(1000);
  });
});

describe('lockRequestTaxTx — nothing is written', () => {
  it('leaves a lock alone when it was read before another writer locked', async () => {
    const request = await seedRequest({ billingCountry: 'AU' });
    const stale = await reload(request.id);
    await lockOnTx(request.id);
    const first = await reload(request.id);
    // A second resolution would now land on the GST-free rule.
    await db
      .update(companyBillingDetails)
      .set({ countryCode: 'NZ' })
      .where(eq(companyBillingDetails.companyId, request.companyId));

    const { request: returned, taxLock } = await db.transaction((tx) =>
      lockRequestTaxTx(tx, stale, { actorUserId: null, source: 'staff_retry' })
    );

    expect(stale.taxLockedAt).toBeNull();
    expect(taxLock).toEqual({ outcome: 'already_locked' });
    expect(returned).toEqual(first);
    expect(await reload(request.id)).toEqual(first);
    expect(first.taxRateBps).toBe(1000);
    expect(await taxLockedAudits(request.id)).toHaveLength(1);
  });

  it('returns already_locked for a locked request and rewrites nothing', async () => {
    const request = await seedRequest({ billingCountry: 'AU' });
    await lockOnTx(request.id);
    const first = await reload(request.id);
    // The rule changing afterwards never touches the lock.
    await disableRule(await auRuleId('domestic'));

    const { request: returned, taxLock } = await lockOnTx(request.id);

    expect(taxLock).toEqual({ outcome: 'already_locked' });
    expect(returned).toEqual(first);
    expect(await reload(request.id)).toEqual(first);
    expect(await taxLockedAudits(request.id)).toHaveLength(1);
  });

  it('never rewrites a lock when the company is flagged afterwards', async () => {
    const request = await seedRequest({ billingCountry: 'US' });
    await lockOnTx(request.id);
    const first = await reload(request.id);
    await setCompanyDeliveredToAustralia(request.companyId);

    const { taxLock } = await lockOnTx(request.id);

    expect(taxLock).toEqual({ outcome: 'already_locked' });
    expect(await reload(request.id)).toEqual(first);
    expect(first.taxRateBps).toBe(0);
  });

  it('fails closed with no_billing_details when the company has no billing row', async () => {
    const request = await seedRequest({ billingCountry: null, companyCountry: 'AU' });

    const { taxLock } = await lockOnTx(request.id);

    expect(taxLock).toEqual({ outcome: 'no_rule', reason: 'no_billing_details' });
    expect(lockColumns(await reload(request.id))).toEqual(UNLOCKED);
    expect(await taxLockedAudits(request.id)).toHaveLength(0);
  });

  it('fails closed with unknown_country for a billing country that is not ISO', async () => {
    const request = await seedRequest({ billingCountry: '1A' });

    const { taxLock } = await lockOnTx(request.id);

    expect(taxLock).toEqual({ outcome: 'no_rule', reason: 'unknown_country' });
    expect(lockColumns(await reload(request.id))).toEqual(UNLOCKED);
    expect(await taxLockedAudits(request.id)).toHaveLength(0);
  });

  it('returns the resolver’s reason when the matching rule is switched off', async () => {
    await disableRule(await auRuleId('domestic'));
    const request = await seedRequest({ billingCountry: 'AU' });

    const { request: returned, taxLock } = await lockOnTx(request.id);

    expect(taxLock).toEqual({ outcome: 'no_rule', reason: 'rule_disabled' });
    expect(lockColumns(returned)).toEqual(UNLOCKED);
    expect(lockColumns(await reload(request.id))).toEqual(UNLOCKED);
    expect(await taxLockedAudits(request.id)).toHaveLength(0);
  });
});

describe('project_requests tax CHECK constraints', () => {
  it('refuses a partial lock (project_requests_tax_lock_complete)', async () => {
    const request = await seedRequest({ billingCountry: 'AU' });
    await expectCheckViolation(
      sql`UPDATE project_requests SET tax_rate_bps = 1000, tax_label = 'GST' WHERE id = ${request.id}`,
      'project_requests_tax_lock_complete'
    );
  });

  it('refuses a note or a preview flag on an unlocked request', async () => {
    const request = await seedRequest({ billingCountry: 'AU' });
    await expectCheckViolation(
      sql`UPDATE project_requests SET tax_note = 'GST-free' WHERE id = ${request.id}`,
      'project_requests_tax_lock_complete'
    );
    await expectCheckViolation(
      sql`UPDATE project_requests SET tax_preview_differed = true WHERE id = ${request.id}`,
      'project_requests_tax_lock_complete'
    );
  });

  it('refuses a locked rate outside 0..10000 (project_requests_tax_rate_range)', async () => {
    const request = await seedRequest({ billingCountry: 'AU' });
    await lockOnTx(request.id);
    await expectCheckViolation(
      sql`UPDATE project_requests SET tax_rate_bps = 10001 WHERE id = ${request.id}`,
      'project_requests_tax_rate_range'
    );
    await expectCheckViolation(
      sql`UPDATE project_requests SET tax_preview_rate_bps = -1 WHERE id = ${request.id}`,
      'project_requests_tax_rate_range'
    );
  });

  it('refuses the flag’s actor without its timestamp, and the reverse', async () => {
    const request = await seedRequest({ billingCountry: 'AU' });
    const staff = await userFactory();
    await expectCheckViolation(
      sql`UPDATE project_requests SET delivered_to_australia_set_by_user_id = ${staff.id} WHERE id = ${request.id}`,
      'project_requests_delivered_to_australia_set_pair'
    );
    await expectCheckViolation(
      sql`UPDATE project_requests SET delivered_to_australia_set_at = now() WHERE id = ${request.id}`,
      'project_requests_delivered_to_australia_set_pair'
    );
  });
});
