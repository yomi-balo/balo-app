import { describe, it, expect, vi } from 'vitest';
import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { db } from '../client';
import { companies, companyBillingDetails } from '../schema';
import { companyFactory, userFactory, projectRequestFactory } from '../test/factories';
import { companiesRepository } from './companies';
import { companyBillingRepository, ensureClientBillingGateConfirmed } from './company-billing';
import { projectRequestsRepository } from './project-requests';

/** The company's own `country_code`, read raw. */
async function companyCountryOf(companyId: string): Promise<string | null> {
  const [row] = await db
    .select({ countryCode: companies.countryCode })
    .from(companies)
    .where(eq(companies.id, companyId));
  if (row === undefined) throw new Error(`company ${companyId} not found`);
  return row.countryCode;
}

/** Inserts a bare (non-personal-defaulting) company row and returns its id. */
async function seedCompany(): Promise<string> {
  const [company] = await db
    .insert(companies)
    .values({ name: 'Acme Co', isPersonal: true })
    .returning();
  if (company === undefined) {
    throw new Error('company insert failed');
  }
  return company.id;
}

/** Seeds a company + a submitter user, returning both ids. */
async function seedCompanyAndUser(): Promise<{ companyId: string; userId: string }> {
  const companyId = await seedCompany();
  const user = await userFactory();
  return { companyId, userId: user.id };
}

// ── companyBillingRepository.upsertByCompanyId ───────────────────────

describe('companyBillingRepository.upsertByCompanyId', () => {
  it('inserts a new row when none exists — fields round-trip, no deletedAt', async () => {
    const { companyId, userId } = await seedCompanyAndUser();

    const { details: row } = await companyBillingRepository.upsertByCompanyId({
      companyId,
      legalName: 'Acme Legal Pty Ltd',
      countryCode: 'AU',
      taxId: '12 345 678 901',
      address: '1 George St, Sydney NSW 2000',
      billingEmail: 'billing@acme.test',
      submittedByUserId: userId,
    });

    expect(row.id).toBeDefined();
    expect(row.companyId).toBe(companyId);
    expect(row.legalName).toBe('Acme Legal Pty Ltd');
    expect(row.countryCode).toBe('AU');
    expect(row.taxId).toBe('12 345 678 901');
    expect(row.address).toBe('1 George St, Sydney NSW 2000');
    expect(row.billingEmail).toBe('billing@acme.test');
    expect(row.submittedByUserId).toBe(userId);
    expect(row.createdAt).toBeInstanceOf(Date);
    expect(row.updatedAt).toBeInstanceOf(Date);
    // Single current fact — no soft-delete column exists on this table.
    expect('deletedAt' in row).toBe(false);
  });

  it('updates in place on conflict — mutates every field, id unchanged', async () => {
    const { companyId, userId } = await seedCompanyAndUser();
    const secondUser = await userFactory();

    const { details: first } = await companyBillingRepository.upsertByCompanyId({
      companyId,
      legalName: 'Acme Legal Pty Ltd',
      countryCode: 'AU',
      taxId: 'AU-TAX-1',
      address: 'Old address',
      billingEmail: 'old@acme.test',
      submittedByUserId: userId,
    });

    const { details: second } = await companyBillingRepository.upsertByCompanyId({
      companyId,
      legalName: 'Acme Global Inc',
      countryCode: 'US',
      taxId: 'US-EIN-9',
      address: 'New address',
      billingEmail: 'new@acme.test',
      submittedByUserId: secondUser.id,
    });

    expect(second.id).toBe(first.id); // same row, updated in place
    expect(second.legalName).toBe('Acme Global Inc');
    expect(second.countryCode).toBe('US');
    expect(second.taxId).toBe('US-EIN-9');
    expect(second.address).toBe('New address');
    expect(second.billingEmail).toBe('new@acme.test');
    expect(second.submittedByUserId).toBe(secondUser.id);
  });

  it('enforces one row per company — two upserts leave exactly one row', async () => {
    const { companyId, userId } = await seedCompanyAndUser();

    await companyBillingRepository.upsertByCompanyId({
      companyId,
      legalName: 'First',
      countryCode: 'AU',
      billingEmail: 'first@acme.test',
      submittedByUserId: userId,
    });
    await companyBillingRepository.upsertByCompanyId({
      companyId,
      legalName: 'Second',
      countryCode: 'AU',
      billingEmail: 'second@acme.test',
      submittedByUserId: userId,
    });

    const rows = await db
      .select()
      .from(companyBillingDetails)
      .where(eq(companyBillingDetails.companyId, companyId));
    expect(rows).toHaveLength(1);
    expect(rows[0]?.legalName).toBe('Second');
  });

  it('persists null taxId and address when omitted (nullable columns)', async () => {
    const { companyId, userId } = await seedCompanyAndUser();

    const { details: row } = await companyBillingRepository.upsertByCompanyId({
      companyId,
      legalName: 'No Tax Co',
      countryCode: 'AU',
      billingEmail: 'billing@notax.test',
      submittedByUserId: userId,
    });

    expect(row.taxId).toBeNull();
    expect(row.address).toBeNull();
  });

  it('bumps updatedAt on update while preserving createdAt', async () => {
    const { companyId, userId } = await seedCompanyAndUser();

    const { details: first } = await companyBillingRepository.upsertByCompanyId({
      companyId,
      legalName: 'First',
      countryCode: 'AU',
      billingEmail: 'first@acme.test',
      submittedByUserId: userId,
    });

    const { details: second } = await companyBillingRepository.upsertByCompanyId({
      companyId,
      legalName: 'Second',
      countryCode: 'AU',
      billingEmail: 'second@acme.test',
      submittedByUserId: userId,
    });

    expect(second.createdAt.getTime()).toBe(first.createdAt.getTime());
    // Compare against the first row's createdAt (the transaction-start timestamp),
    // NOT first.updatedAt: under transaction-per-test both insert timestamps equal the
    // transaction start, so a `>= first.updatedAt` check is a tautology that passes even
    // if the onConflict `updatedAt` bump is dropped. The bump sets updatedAt to a JS
    // `new Date()` captured after the transaction started, so it is strictly greater —
    // this assertion fails if the bump ever regresses.
    expect(second.updatedAt.getTime()).toBeGreaterThan(first.createdAt.getTime());
  });

  it('throws on a non-existent companyId (cascade FK enforcement)', async () => {
    const user = await userFactory();

    await expect(
      companyBillingRepository.upsertByCompanyId({
        companyId: randomUUID(),
        legalName: 'Orphan Co',
        countryCode: 'AU',
        billingEmail: 'orphan@acme.test',
        submittedByUserId: user.id,
      })
    ).rejects.toThrow();
  });

  it('throws on a non-existent submittedByUserId (restrict FK enforcement)', async () => {
    const companyId = await seedCompany();

    await expect(
      companyBillingRepository.upsertByCompanyId({
        companyId,
        legalName: 'Bad Submitter Co',
        countryCode: 'AU',
        billingEmail: 'billing@acme.test',
        submittedByUserId: randomUUID(),
      })
    ).rejects.toThrow();
  });

  // ── BAL-712: the company country fill ──

  it('fills a NULL company country from the billing country in the same call', async () => {
    const { companyId, userId } = await seedCompanyAndUser();
    expect(await companyCountryOf(companyId)).toBeNull();

    const result = await companyBillingRepository.upsertByCompanyId({
      companyId,
      legalName: 'Kiwi Co Ltd',
      countryCode: 'NZ',
      billingEmail: 'billing@kiwi.test',
      submittedByUserId: userId,
    });

    expect(result.companyCountryFilled).toBe(true);
    expect(result.details.countryCode).toBe('NZ');
    expect(await companyCountryOf(companyId)).toBe('NZ');
  });

  it('never overwrites a company country that is already set', async () => {
    const company = await companyFactory({ countryCode: 'AU' });
    const user = await userFactory();

    const result = await companyBillingRepository.upsertByCompanyId({
      companyId: company.id,
      legalName: 'Acme Global Inc',
      countryCode: 'US',
      billingEmail: 'billing@acme.test',
      submittedByUserId: user.id,
    });

    expect(result.companyCountryFilled).toBe(false);
    expect(result.details.countryCode).toBe('US');
    expect(await companyCountryOf(company.id)).toBe('AU');
  });

  it('reports no fill on an edit once the first capture has filled the country', async () => {
    const { companyId, userId } = await seedCompanyAndUser();
    const input = {
      companyId,
      legalName: 'Acme Legal Pty Ltd',
      billingEmail: 'billing@acme.test',
      submittedByUserId: userId,
    };

    const first = await companyBillingRepository.upsertByCompanyId({ ...input, countryCode: 'AU' });
    const edit = await companyBillingRepository.upsertByCompanyId({ ...input, countryCode: 'NZ' });

    expect(first.companyCountryFilled).toBe(true);
    expect(edit.companyCountryFilled).toBe(false);
    expect(edit.details.countryCode).toBe('NZ');
    expect(await companyCountryOf(companyId)).toBe('AU');
  });

  it('fills on the upsert’s own transaction, never the base client', async () => {
    // The test harness runs every statement on one connection, so a fill issued on the base
    // `db` would still roll back with the savepoint and the rollback test below could not
    // tell the two apart. Pinning the executor is what makes that regression visible.
    const { companyId, userId } = await seedCompanyAndUser();
    const spy = vi.spyOn(companiesRepository, 'fillCountryIfNull');

    await companyBillingRepository.upsertByCompanyId({
      companyId,
      legalName: 'Acme Legal Pty Ltd',
      countryCode: 'AU',
      billingEmail: 'billing@acme.test',
      submittedByUserId: userId,
    });

    const [call] = spy.mock.calls;
    spy.mockRestore();
    expect(call?.slice(0, 2)).toEqual([companyId, 'AU']);
    expect(call?.[2]).toBeDefined();
    expect(call?.[2]).not.toBe(db);
  });

  it('rolls the billing row back when the country fill throws (one transaction)', async () => {
    const { companyId, userId } = await seedCompanyAndUser();
    const spy = vi
      .spyOn(companiesRepository, 'fillCountryIfNull')
      .mockRejectedValueOnce(new Error('fill boom'));

    await expect(
      companyBillingRepository.upsertByCompanyId({
        companyId,
        legalName: 'Acme Legal Pty Ltd',
        countryCode: 'AU',
        billingEmail: 'billing@acme.test',
        submittedByUserId: userId,
      })
    ).rejects.toThrow('fill boom');
    spy.mockRestore();

    await expect(companyBillingRepository.findByCompanyId(companyId)).resolves.toBeUndefined();
    expect(await companyCountryOf(companyId)).toBeNull();
  });
});

// ── companyBillingRepository.findByCompanyId ─────────────────────────

describe('companyBillingRepository.findByCompanyId', () => {
  it('returns the row for a company that has billing details', async () => {
    const { companyId, userId } = await seedCompanyAndUser();

    await companyBillingRepository.upsertByCompanyId({
      companyId,
      legalName: 'Findable Co',
      countryCode: 'AU',
      billingEmail: 'billing@findable.test',
      submittedByUserId: userId,
    });

    const found = await companyBillingRepository.findByCompanyId(companyId);
    expect(found).toBeDefined();
    expect(found?.companyId).toBe(companyId);
    expect(found?.legalName).toBe('Findable Co');
  });

  it('returns undefined for a company with no billing details', async () => {
    const companyId = await seedCompany();

    const found = await companyBillingRepository.findByCompanyId(companyId);
    expect(found).toBeUndefined();
  });
});

// ── ensureClientBillingGateConfirmed ─────────────────────────────────

describe('ensureClientBillingGateConfirmed', () => {
  it('[branch 1] throws for an unknown or soft-deleted request', async () => {
    // Unknown id.
    await expect(ensureClientBillingGateConfirmed(randomUUID())).rejects.toThrow();

    // Soft-deleted request → findById returns undefined → throws (fail loud).
    const deleted = await projectRequestFactory({
      status: 'accepted',
      deletedAt: new Date(),
    });
    await expect(ensureClientBillingGateConfirmed(deleted.id)).rejects.toThrow();
  });

  it('[branch 2] no-op when clientBillingConfirmedAt is already set (before the status check)', async () => {
    const alreadyConfirmedAt = new Date('2026-01-01T00:00:00.000Z');
    // Deliberately NON-accepted status: proves the already-confirmed check runs
    // BEFORE the status guard (would otherwise never reach here).
    const request = await projectRequestFactory({
      status: 'proposal_submitted',
      clientBillingConfirmedAt: alreadyConfirmedAt,
    });

    await expect(ensureClientBillingGateConfirmed(request.id)).resolves.toBeNull();

    const reloaded = await projectRequestsRepository.findById(request.id);
    expect(reloaded?.clientBillingConfirmedAt?.getTime()).toBe(alreadyConfirmedAt.getTime());
  });

  it('[branch 3] no-op when no billing details exist for the company (status accepted)', async () => {
    const request = await projectRequestFactory({ status: 'accepted' });
    // No billing seeded for request.companyId.

    await expect(ensureClientBillingGateConfirmed(request.id)).resolves.toBeNull();

    const reloaded = await projectRequestsRepository.findById(request.id);
    expect(reloaded?.clientBillingConfirmedAt).toBeNull();
  });

  it('[branch 4] no-op when status is not accepted even though billing exists (no InvalidKickoffStateError)', async () => {
    const request = await projectRequestFactory({ status: 'proposal_submitted' });
    await companyBillingRepository.upsertByCompanyId({
      companyId: request.companyId,
      legalName: 'Billing Co',
      countryCode: 'AU',
      billingEmail: 'billing@co.test',
      submittedByUserId: request.createdByUserId,
    });

    await expect(ensureClientBillingGateConfirmed(request.id)).resolves.toBeNull();

    const reloaded = await projectRequestsRepository.findById(request.id);
    expect(reloaded?.clientBillingConfirmedAt).toBeNull();
    expect(reloaded?.status).toBe('proposal_submitted');
  });

  it('[branch 5] confirms the gate when status is accepted AND billing exists, returning the tax lock', async () => {
    const request = await projectRequestFactory({ status: 'accepted' });
    await companyBillingRepository.upsertByCompanyId({
      companyId: request.companyId,
      legalName: 'Billing Co',
      countryCode: 'AU',
      billingEmail: 'billing@co.test',
      submittedByUserId: request.createdByUserId,
    });

    const taxLock = await ensureClientBillingGateConfirmed(request.id);

    expect(taxLock).toMatchObject({
      outcome: 'locked',
      billingEntityCode: 'AU',
      rateBps: 1000,
      label: 'GST',
      previewDiffered: false,
    });
    const reloaded = await projectRequestsRepository.findById(request.id);
    expect(reloaded?.clientBillingConfirmedAt).toBeInstanceOf(Date);
    expect(reloaded?.taxLockedAt).toBeInstanceOf(Date);
  });

  it('[idempotency] a second call after a confirm preserves the original timestamp', async () => {
    const request = await projectRequestFactory({ status: 'accepted' });
    await companyBillingRepository.upsertByCompanyId({
      companyId: request.companyId,
      legalName: 'Billing Co',
      countryCode: 'AU',
      billingEmail: 'billing@co.test',
      submittedByUserId: request.createdByUserId,
    });

    await ensureClientBillingGateConfirmed(request.id);
    const afterFirst = await projectRequestsRepository.findById(request.id);
    const firstAt = afterFirst?.clientBillingConfirmedAt;
    expect(firstAt).toBeInstanceOf(Date);

    await expect(ensureClientBillingGateConfirmed(request.id)).resolves.toBeNull();
    const afterSecond = await projectRequestsRepository.findById(request.id);

    expect(afterSecond?.clientBillingConfirmedAt?.getTime()).toBe(firstAt?.getTime());
  });
});
