import { describe, it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import { count, eq, inArray } from 'drizzle-orm';
import { db } from '../client';
import {
  auditEvents,
  companies,
  partyDomains,
  partyInvites,
  projectRequests,
  type NewProjectRequest,
} from '../schema';
import { companyFactory, companyMemberFactory, userFactory } from '../test/factories';
import {
  CLIENT_PROVISIONING_AUDIT,
  clientProvisioningRepository,
  type ProvisionClientRequestInput,
  type ProvisionClientRequestResult,
  type ProvisionTarget,
} from './client-provisioning';

/**
 * Integration tests for staff client setup (BAL-693). Real PG16, per-test rollback; the
 * composer's own `db.transaction` runs as a SAVEPOINT inside the test transaction, so a refusal
 * that rolls it back leaves the outer transaction usable and observable.
 */

const NOW = new Date('2030-03-01T00:00:00.000Z');

type RequestFields = Omit<NewProjectRequest, 'companyId' | 'createdByUserId'>;

function requestFields(): RequestFields {
  return {
    sendTo: 'match',
    title: 'Lead routing rebuild',
    description: '<p>Rebuild lead routing in Flow.</p>',
  };
}

function uniqueDomain(): string {
  return `client-${randomUUID().slice(0, 8)}.example`;
}

function contactEmail(domain: string, local = 'dana'): string {
  return `${local}@${domain}`;
}

async function staffUser(): Promise<string> {
  const user = await userFactory({ platformRole: 'admin' });
  return user.id;
}

function buildInput(
  actorUserId: string,
  target: ProvisionTarget,
  email: string,
  baloOwnerUserId: string | null = null
): ProvisionClientRequestInput {
  return {
    actorUserId,
    target,
    contact: { email, firstName: 'Dana', lastName: 'Lee', jobTitle: 'Head of Ops' },
    baloOwnerUserId,
    request: { request: requestFields(), tagIds: [], productIds: [], documents: [] },
  };
}

async function provisionCreated(
  input: ProvisionClientRequestInput
): Promise<Extract<ProvisionClientRequestResult, { outcome: 'created' }>> {
  const result = await clientProvisioningRepository.provisionClientRequest(input, NOW);
  if (result.outcome !== 'created') throw new Error(`expected created, got ${result.outcome}`);
  return result;
}

async function companyCount(): Promise<number> {
  const [row] = await db.select({ total: count() }).from(companies);
  return row?.total ?? 0;
}

async function requestCount(): Promise<number> {
  const [row] = await db.select({ total: count() }).from(projectRequests);
  return row?.total ?? 0;
}

async function inviteCount(): Promise<number> {
  const [row] = await db.select({ total: count() }).from(partyInvites);
  return row?.total ?? 0;
}

async function auditActionsFor(entityId: string): Promise<string[]> {
  const rows = await db
    .select({ action: auditEvents.action })
    .from(auditEvents)
    .where(eq(auditEvents.entityId, entityId));
  return rows.map((row) => row.action);
}

async function auditActionsForAll(entityIds: string[]): Promise<string[]> {
  const rows = await db
    .select({ action: auditEvents.action })
    .from(auditEvents)
    .where(inArray(auditEvents.entityId, entityIds));
  return rows.map((row) => row.action);
}

describe('clientProvisioningRepository.provisionClientRequest — new company', () => {
  it('writes the company, domain, unsent owner invite, request, owner and every audit row', async () => {
    const actor = await staffUser();
    const owner = await staffUser();
    const domain = uniqueDomain();
    const email = contactEmail(domain);

    const result = await provisionCreated(
      buildInput(actor, { kind: 'new', companyName: 'Northwind Industrial', domain }, email, owner)
    );

    expect(result).toMatchObject({
      outcome: 'created',
      inviteRole: 'owner',
      inviteCreated: true,
    });
    expect(result.ownerAssignAuditId).not.toBeNull();

    const [company] = await db.select().from(companies).where(eq(companies.id, result.companyId));
    expect(company).toMatchObject({
      name: 'Northwind Industrial',
      isPersonal: false,
      domainJoinMode: 'request',
    });

    const domainRows = await db
      .select()
      .from(partyDomains)
      .where(eq(partyDomains.partyId, result.companyId));
    expect(domainRows).toHaveLength(1);
    expect(domainRows[0]).toMatchObject({
      partyType: 'company',
      domain,
      source: 'admin_added',
      createdByUserId: actor,
    });
    expect(await auditActionsFor(domainRows[0]?.id ?? '')).toEqual(['party_domain.staff_added']);

    const [invite] = await db
      .select()
      .from(partyInvites)
      .where(eq(partyInvites.id, result.inviteId));
    expect(invite).toMatchObject({
      partyType: 'company',
      partyId: result.companyId,
      email,
      grantsRole: 'owner',
      sendCount: 0,
      firstName: 'Dana',
      lastName: 'Lee',
      jobTitle: 'Head of Ops',
      invitedByUserId: actor,
    });

    const [request] = await db
      .select()
      .from(projectRequests)
      .where(eq(projectRequests.id, result.projectRequestId));
    expect(request).toMatchObject({
      companyId: result.companyId,
      createdByUserId: actor,
      sendTo: 'match',
      baloOwnerUserId: owner,
    });

    expect(await auditActionsFor(result.companyId)).toEqual([
      CLIENT_PROVISIONING_AUDIT.COMPANY_PROVISIONED,
    ]);
    expect(await auditActionsFor(result.inviteId)).toEqual(['party_invite.created']);
    expect((await auditActionsFor(result.projectRequestId)).sort()).toEqual([
      'project_request.owner_assigned',
      CLIENT_PROVISIONING_AUDIT.REQUEST_RAISED,
    ]);
    const everything = await auditActionsForAll([
      result.companyId,
      result.inviteId,
      result.projectRequestId,
    ]);
    expect(everything).not.toContain('party_invite.sent');
  });

  it('records the company, domain and invite inside the audit metadata contract', async () => {
    const actor = await staffUser();
    const domain = uniqueDomain();

    const result = await provisionCreated(
      buildInput(
        actor,
        { kind: 'new', companyName: 'Northwind Industrial', domain },
        contactEmail(domain)
      )
    );

    const rows = await db
      .select({ action: auditEvents.action, metadata: auditEvents.metadata })
      .from(auditEvents)
      .where(inArray(auditEvents.entityId, [result.companyId, result.projectRequestId]));
    const byAction = new Map(rows.map((row) => [row.action, row.metadata]));
    expect(byAction.get(CLIENT_PROVISIONING_AUDIT.COMPANY_PROVISIONED)).toEqual({
      name: 'Northwind Industrial',
      domain,
    });
    expect(byAction.get(CLIENT_PROVISIONING_AUDIT.REQUEST_RAISED)).toEqual({
      companyId: result.companyId,
      companyProvisioned: true,
      inviteId: result.inviteId,
    });
    expect(result.ownerAssignAuditId).toBeNull();
  });

  it('creates a company with no domain row for a personal address', async () => {
    const actor = await staffUser();

    const result = await provisionCreated(
      buildInput(
        actor,
        { kind: 'new', companyName: 'Dana Lee Consulting', domain: null },
        `dana-${randomUUID().slice(0, 8)}@gmail.com`
      )
    );

    const domains = await db
      .select()
      .from(partyDomains)
      .where(eq(partyDomains.partyId, result.companyId));
    expect(domains).toHaveLength(0);
    expect(result.inviteRole).toBe('owner');
  });

  it('rolls everything back with domain_taken when another company owns the domain', async () => {
    const actor = await staffUser();
    const domain = uniqueDomain();
    const existing = await companyFactory();
    await db.insert(partyDomains).values({
      partyType: 'company',
      partyId: existing.id,
      domain,
      source: 'admin_added',
      createdByUserId: actor,
    });
    const before = { companies: await companyCount(), requests: await requestCount() };
    const invitesBefore = await inviteCount();

    const result = await clientProvisioningRepository.provisionClientRequest(
      buildInput(actor, { kind: 'new', companyName: 'Late Arrival', domain }, contactEmail(domain)),
      NOW
    );

    expect(result).toEqual({ outcome: 'domain_taken' });
    expect(await companyCount()).toBe(before.companies);
    expect(await requestCount()).toBe(before.requests);
    expect(await inviteCount()).toBe(invitesBefore);
  });

  it('rolls everything back with owner_not_staff when the chosen owner is not staff', async () => {
    const actor = await staffUser();
    const notStaff = await userFactory({ platformRole: 'user' });
    const domain = uniqueDomain();
    const before = { companies: await companyCount(), requests: await requestCount() };

    const result = await clientProvisioningRepository.provisionClientRequest(
      buildInput(
        actor,
        { kind: 'new', companyName: 'Northwind Industrial', domain },
        contactEmail(domain),
        notStaff.id
      ),
      NOW
    );

    expect(result).toEqual({ outcome: 'owner_not_staff' });
    expect(await companyCount()).toBe(before.companies);
    expect(await requestCount()).toBe(before.requests);
    const leftoverDomains = await db
      .select()
      .from(partyDomains)
      .where(eq(partyDomains.domain, domain));
    expect(leftoverDomains).toHaveLength(0);
  });

  it('rolls back with owner_not_staff when the chosen owner does not exist', async () => {
    const actor = await staffUser();
    const domain = uniqueDomain();

    const result = await clientProvisioningRepository.provisionClientRequest(
      buildInput(
        actor,
        { kind: 'new', companyName: 'Northwind Industrial', domain },
        contactEmail(domain),
        randomUUID()
      ),
      NOW
    );

    expect(result).toEqual({ outcome: 'owner_not_staff' });
  });
});

describe('clientProvisioningRepository.provisionClientRequest — existing unclaimed company', () => {
  async function seedUnclaimed(
    actor: string
  ): Promise<{ companyId: string; domain: string; firstEmail: string }> {
    const domain = uniqueDomain();
    const firstEmail = contactEmail(domain, 'first');
    const first = await provisionCreated(
      buildInput(actor, { kind: 'new', companyName: 'Northwind Industrial', domain }, firstEmail)
    );
    return { companyId: first.companyId, domain, firstEmail };
  }

  it('reuses the company and gives a new contact a member invite', async () => {
    const actor = await staffUser();
    const { companyId, domain } = await seedUnclaimed(actor);
    const companiesBefore = await companyCount();

    const result = await provisionCreated(
      buildInput(actor, { kind: 'existing', companyId }, contactEmail(domain, 'second'))
    );

    expect(result.companyId).toBe(companyId);
    expect(result.inviteRole).toBe('member');
    expect(result.inviteCreated).toBe(true);
    expect(await companyCount()).toBe(companiesBefore);
    const [invite] = await db
      .select()
      .from(partyInvites)
      .where(eq(partyInvites.id, result.inviteId));
    expect(invite?.grantsRole).toBeNull();
    const [request] = await db
      .select()
      .from(projectRequests)
      .where(eq(projectRequests.id, result.projectRequestId));
    expect(request?.companyId).toBe(companyId);
    expect(await auditActionsFor(result.projectRequestId)).toEqual([
      CLIENT_PROVISIONING_AUDIT.REQUEST_RAISED,
    ]);
    const raised = await db
      .select({ metadata: auditEvents.metadata })
      .from(auditEvents)
      .where(eq(auditEvents.entityId, result.projectRequestId));
    expect(raised[0]?.metadata).toMatchObject({ companyProvisioned: false });
  });

  it('reuses the invite when the same contact is raised twice', async () => {
    const actor = await staffUser();
    const { companyId, firstEmail } = await seedUnclaimed(actor);
    const invitesBefore = await inviteCount();

    const result = await provisionCreated(
      buildInput(actor, { kind: 'existing', companyId }, firstEmail)
    );

    expect(result.inviteCreated).toBe(false);
    // The reused row is the first contact's OWNER invite — report its actual grant.
    expect(result.inviteRole).toBe('owner');
    expect(await inviteCount()).toBe(invitesBefore);
  });

  it('gives the new contact the owner invite when no live owner invite remains', async () => {
    const actor = await staffUser();
    const { companyId, domain, firstEmail } = await seedUnclaimed(actor);
    await db.update(partyInvites).set({ deletedAt: NOW }).where(eq(partyInvites.email, firstEmail));

    const result = await provisionCreated(
      buildInput(actor, { kind: 'existing', companyId }, contactEmail(domain, 'second'))
    );

    expect(result.inviteRole).toBe('owner');
  });

  it('refuses a company with members and writes nothing', async () => {
    const actor = await staffUser();
    const company = await companyFactory();
    const member = await userFactory();
    await companyMemberFactory({ companyId: company.id, userId: member.id, role: 'owner' });
    const requestsBefore = await requestCount();
    const invitesBefore = await inviteCount();

    const result = await clientProvisioningRepository.provisionClientRequest(
      buildInput(actor, { kind: 'existing', companyId: company.id }, 'dana@members.example'),
      NOW
    );

    expect(result).toEqual({ outcome: 'company_has_members' });
    expect(await requestCount()).toBe(requestsBefore);
    expect(await inviteCount()).toBe(invitesBefore);
  });

  it('treats a company whose only members were removed as unclaimed', async () => {
    const actor = await staffUser();
    const company = await companyFactory();
    const member = await userFactory();
    await companyMemberFactory({
      companyId: company.id,
      userId: member.id,
      role: 'owner',
      deletedAt: NOW,
    });

    const result = await provisionCreated(
      buildInput(actor, { kind: 'existing', companyId: company.id }, 'dana@removed.example')
    );

    expect(result.companyId).toBe(company.id);
  });

  it('refuses a missing company and a personal workspace as company_not_found', async () => {
    const actor = await staffUser();
    const personal = await companyFactory({ isPersonal: true });

    for (const companyId of [randomUUID(), personal.id]) {
      expect(
        await clientProvisioningRepository.provisionClientRequest(
          buildInput(actor, { kind: 'existing', companyId }, 'dana@nowhere.example'),
          NOW
        )
      ).toEqual({ outcome: 'company_not_found' });
    }
  });
});
