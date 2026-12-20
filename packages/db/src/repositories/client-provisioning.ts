import { and, eq, isNull } from 'drizzle-orm';
import { db } from '../client';
import { companies, companyMembers, type NewProjectRequest } from '../schema';
import type { DbExecutor } from './_shared/db-executor';
import { auditEventsRepository } from './audit-events';
import { assertCompanyCountryCode, companiesRepository } from './companies';
import { addStaffDomainInTx } from './party-domains-staff';
import { insertUnsentCompanyInviteInTx, partyInvitesRepository } from './party-invites';
import {
  assignOwnerInTx,
  insertProjectRequestInTx,
  type CreateProjectRequestInput,
} from './project-requests';

/**
 * Staff client setup (BAL-693) — the ONE transaction that stands a client up before anyone at it
 * has signed in: the company (or an unclaimed one), its `admin_added` domain, the contact's
 * UNSENT invite, the project request and its Balo owner, each with its audit row.
 *
 * ⚠ REQUEST-LOCK EXEMPTION (`_shared/request-lock.ts`): the request id is minted by an INSERT
 * inside this same transaction, so nothing else can reach it before commit.
 *
 * ⚠ NOTHING IS SENT. Like every repository this one never notifies; the invite is written with
 * `send_count = 0` and audited `party_invite.created`, never `party_invite.sent`. Sending and
 * accepting belong to BAL-694. Capability checks (`PROVISION_CLIENT_COMPANY`, the owner-assign
 * capability) are the caller's.
 *
 * Every refusal after the first write throws {@link ProvisionRollbackError} so the transaction
 * ROLLS BACK (an early `return` would COMMIT the company row); it is mapped to its outcome
 * outside the transaction and never escapes this module.
 */

export const CLIENT_PROVISIONING_AUDIT = {
  COMPANY_PROVISIONED: 'company.provisioned_by_staff',
  REQUEST_RAISED: 'project_request.raised_for_company',
} as const;

/** The reason recorded on the staff domain-add audit row. */
const DOMAIN_REASON = 'Set up for a client before sign-up';

/**
 * BAL-712: a new company is always created with its country. An existing unclaimed company
 * carries the staff-chosen country only when it has none yet (`null` otherwise); it fills a
 * NULL and never overwrites a set one.
 */
export type ProvisionTarget =
  | { kind: 'new'; companyName: string; domain: string | null; countryCode: string }
  | { kind: 'existing'; companyId: string; countryCode: string | null };

export interface ProvisionClientRequestInput {
  actorUserId: string;
  target: ProvisionTarget;
  contact: { email: string; firstName: string; lastName: string; jobTitle: string | null };
  baloOwnerUserId: string | null;
  request: Omit<CreateProjectRequestInput, 'request'> & {
    request: Omit<NewProjectRequest, 'companyId' | 'createdByUserId'>;
  };
}

export type ProvisionClientRequestRefusal =
  | 'domain_taken'
  | 'company_has_members'
  | 'company_not_found'
  | 'owner_not_staff';

export type ProvisionClientRequestResult =
  | {
      outcome: 'created';
      companyId: string;
      projectRequestId: string;
      inviteId: string;
      inviteRole: 'owner' | 'member';
      inviteCreated: boolean;
      /**
       * Whether this call wrote the company's country: always true for a new company; for an
       * existing one, true only when it filled a NULL.
       */
      countrySet: boolean;
      /** The `project_request.owner_assigned` audit row, or null when no owner was named. */
      ownerAssignAuditId: string | null;
    }
  | { outcome: ProvisionClientRequestRefusal };

type DbTx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/** Raised inside the transaction to roll it back; mapped to a refusal outside it. */
class ProvisionRollbackError extends Error {
  constructor(public readonly outcome: ProvisionClientRequestRefusal) {
    super(`client provisioning refused: ${outcome}`);
    this.name = 'ProvisionRollbackError';
  }
}

/** Insert a staff-provisioned company and audit it; returns its id. */
async function insertProvisionedCompany(
  tx: DbExecutor,
  actorUserId: string,
  target: Extract<ProvisionTarget, { kind: 'new' }>
): Promise<string> {
  const { companyName, domain, countryCode } = target;
  assertCompanyCountryCode(countryCode);
  const [company] = await tx
    .insert(companies)
    .values({ name: companyName, countryCode, isPersonal: false, domainJoinMode: 'auto' })
    .returning({ id: companies.id });
  if (company === undefined) {
    throw new Error('Failed to insert provisioned company');
  }
  await auditEventsRepository.record(
    {
      actorUserId,
      action: CLIENT_PROVISIONING_AUDIT.COMPANY_PROVISIONED,
      entityType: 'company',
      entityId: company.id,
      metadata: { name: companyName, domain, countryCode },
    },
    tx
  );
  return company.id;
}

/** Lock an existing, non-personal, still-unclaimed company; raise a refusal otherwise. */
async function lockUnclaimedCompany(tx: DbExecutor, companyId: string): Promise<void> {
  const [company] = await tx
    .select({ id: companies.id, isPersonal: companies.isPersonal })
    .from(companies)
    .where(eq(companies.id, companyId))
    .for('update');
  if (company === undefined || company.isPersonal) {
    throw new ProvisionRollbackError('company_not_found');
  }
  const [member] = await tx
    .select({ id: companyMembers.id })
    .from(companyMembers)
    .where(and(eq(companyMembers.companyId, companyId), isNull(companyMembers.deletedAt)))
    .limit(1);
  if (member !== undefined) {
    throw new ProvisionRollbackError('company_has_members');
  }
}

/**
 * Step 1 + 2: the target company id, creating the company and its domain when it is new. An
 * existing company's NULL country is filled under the row lock; a set one is left alone.
 */
async function resolveTargetCompany(
  tx: DbExecutor,
  input: ProvisionClientRequestInput
): Promise<{ companyId: string; provisioned: boolean; countrySet: boolean }> {
  const { target, actorUserId } = input;
  if (target.kind === 'existing') {
    await lockUnclaimedCompany(tx, target.companyId);
    const countrySet =
      target.countryCode !== null &&
      (await companiesRepository.fillCountryIfNull(target.companyId, target.countryCode, tx));
    return { companyId: target.companyId, provisioned: false, countrySet };
  }

  const companyId = await insertProvisionedCompany(tx, actorUserId, target);
  if (target.domain !== null) {
    const added = await addStaffDomainInTx(tx, {
      partyType: 'company',
      partyId: companyId,
      domain: target.domain,
      actorUserId,
      reason: DOMAIN_REASON,
    });
    if (added.outcome !== 'added') {
      throw new ProvisionRollbackError('domain_taken');
    }
  }
  return { companyId, provisioned: true, countrySet: true };
}

/** D3: the first contact keeps the owner invite; a later contact is a member unless none exists. */
async function inviteRoleFor(
  tx: DbExecutor,
  companyId: string,
  provisioned: boolean
): Promise<'owner' | null> {
  if (provisioned) return 'owner';
  const pending = await partyInvitesRepository.findPendingOwnerInvite(companyId, tx);
  return pending === undefined ? 'owner' : null;
}

async function runProvisioning(
  tx: DbTx,
  input: ProvisionClientRequestInput,
  now: Date
): Promise<ProvisionClientRequestResult> {
  const { actorUserId, contact } = input;
  const { companyId, provisioned, countrySet } = await resolveTargetCompany(tx, input);

  const grantsRole = await inviteRoleFor(tx, companyId, provisioned);
  const invite = await insertUnsentCompanyInviteInTx(
    tx,
    {
      companyId,
      email: contact.email,
      firstName: contact.firstName,
      lastName: contact.lastName,
      jobTitle: contact.jobTitle,
      grantsRole,
      invitedByUserId: actorUserId,
    },
    now
  );

  const request = await insertProjectRequestInTx(tx, {
    ...input.request,
    request: { ...input.request.request, companyId, createdByUserId: actorUserId },
  });

  await auditEventsRepository.record(
    {
      actorUserId,
      action: CLIENT_PROVISIONING_AUDIT.REQUEST_RAISED,
      entityType: 'project_request',
      entityId: request.id,
      metadata: { companyId, companyProvisioned: provisioned, inviteId: invite.inviteId },
    },
    tx
  );

  let ownerAssignAuditId: string | null = null;
  if (input.baloOwnerUserId !== null) {
    const assigned = await assignOwnerInTx(tx, {
      requestId: request.id,
      ownerUserId: input.baloOwnerUserId,
      actorUserId,
    });
    if (assigned.outcome === 'not_staff' || assigned.outcome === 'owner_not_found') {
      throw new ProvisionRollbackError('owner_not_staff');
    }
    ownerAssignAuditId = assigned.outcome === 'assigned' ? assigned.auditId : null;
  }

  return {
    outcome: 'created',
    companyId,
    projectRequestId: request.id,
    inviteId: invite.inviteId,
    inviteRole: invite.grantsRole ?? 'member',
    inviteCreated: invite.created,
    countrySet,
    ownerAssignAuditId,
  };
}

export const clientProvisioningRepository = {
  /**
   * Set a client up and raise its first request in ONE transaction, all or nothing. Any refusal
   * (`domain_taken`, `company_has_members`, `company_not_found`, `owner_not_staff`) rolls back
   * every write, including the company row.
   */
  provisionClientRequest: async (
    input: ProvisionClientRequestInput,
    now: Date = new Date()
  ): Promise<ProvisionClientRequestResult> => {
    try {
      return await db.transaction(async (tx) => runProvisioning(tx, input, now));
    } catch (error) {
      if (error instanceof ProvisionRollbackError) {
        return { outcome: error.outcome };
      }
      throw error;
    }
  },
};
