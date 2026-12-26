'use server';
import 'server-only';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { clientProvisioningRepository, type ProvisionClientRequestRefusal } from '@balo/db';
import { DEFAULT_BALO_FEE_BPS } from '@balo/shared/pricing';
import type { SessionUser } from '@/lib/auth/session';
import {
  trackServerAndFlush,
  CLIENT_SETUP_SERVER_EVENTS,
  COMPANY_SERVER_EVENTS,
} from '@/lib/analytics/server';
import { actorHoldsPlatformCapability } from '@/lib/authz/live-platform-capability';
import { hasPlatformCapability, PLATFORM_CAPABILITIES } from '@/lib/authz/platform';
import { canRaiseRequestForCompany } from '@/lib/authz/raise-request-for-company';
import { splitDocumentsBySharing } from '@/lib/client-setup/document-sharing';
import { clientSetupSchema, type ClientSetupInput } from '@/lib/client-setup/schema';
import { loadClientSetupDomainCheck } from '@/lib/client-setup/load-domain-check';
import type { RawProjectRequestInput, SubmitRaisedRequestResult } from '@/lib/client-setup/types';
import { log } from '@/lib/logging';
import { MAX_DOCUMENTS, projectRequestInputSchema } from '@/lib/project-request/actions/schemas';
import { queueRequestStarterMatch } from '@/lib/project-request/request-starter-match';
import {
  SUBMIT_GENERIC_ERROR,
  prepareProjectRequestSubmission,
} from '@/lib/project-request/submit-request-core';
import { runAssignOwnerFanout } from '@/app/(dashboard)/projects/[requestId]/_actions/_shared/assign-owner-fanout';
import {
  CLIENT_PROVISIONER_DENIED,
  requireClientProvisioner,
} from './_shared/require-client-provisioner';

type DomainCheckLabel = 'new' | 'unclaimed_existing' | 'personal';

interface RaisedTarget {
  target: Parameters<typeof clientProvisioningRepository.provisionClientRequest>[0]['target'];
  companyName: string;
  domainCheck: DomainCheckLabel;
  domain: string;
}

type Step<T> = ({ ok: true } & T) | { ok: false; error: string; recheck?: boolean };

const inputSchema = z.object({
  setup: clientSetupSchema,
  request: projectRequestInputSchema,
  // R2 keys ticked "Share with the expert and client". Absent means every file is private.
  sharedDocumentKeys: z.array(z.string().min(1)).max(MAX_DOCUMENTS).optional(),
});
const INVALID_INPUT = 'Check the details and try again.';
const COUNTRY_REQUIRED = "Choose the company's country.";
const CHECK_AGAIN = "That email's domain is already on Balo. Go back and check it again.";

function parseRaisedInput(input: unknown): Step<{
  setup: z.output<typeof clientSetupSchema>;
  request: z.output<typeof projectRequestInputSchema>;
  sharedDocumentKeys: string[];
}> {
  const parsed = inputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: INVALID_INPUT };
  const { setup, request, sharedDocumentKeys = [] } = parsed.data;
  // Raise mode is Match-only and never converts a case (BAL-693 D5): refuse rather than coerce.
  if (request.sendTo !== 'match' || request.sourceCaseId !== undefined) {
    return { ok: false, error: INVALID_INPUT };
  }
  return { ok: true, setup, request, sharedDocumentKeys };
}

/**
 * The domain check is re-run here and is authoritative: the browser's earlier answer, and any
 * company id it carried, are never trusted. A domain that became claimed since the check refuses.
 */
async function resolveTarget(
  user: SessionUser,
  setup: z.output<typeof clientSetupSchema>
): Promise<Step<RaisedTarget>> {
  const check = await loadClientSetupDomainCheck(setup.contactEmail);
  if (check === null || check.state === 'on_balo') {
    log.warn('Raised request refused — domain check stale or blocked', {
      actorUserId: user.id,
      state: check?.state ?? 'invalid',
      domain: check?.domain,
    });
    return { ok: false, error: CHECK_AGAIN, recheck: true };
  }
  const companyId = check.state === 'unclaimed' ? check.companyId : null;
  if (!(await canRaiseRequestForCompany(user, companyId))) {
    log.warn('Raised request refused — company can no longer be raised for', {
      actorUserId: user.id,
      domain: check.domain,
    });
    // The capability alone still passing means the COMPANY is what changed (people joined since
    // the check), not this staff member's permission — say so rather than "not allowed".
    if (check.state === 'unclaimed' && (await canRaiseRequestForCompany(user, null))) {
      return {
        ok: false,
        error: refusalCopy('company_has_members', {
          domain: check.domain,
          companyName: check.companyName,
        }),
      };
    }
    return { ok: false, error: CLIENT_PROVISIONER_DENIED };
  }
  // BAL-712 — a new company is always created with its country; an unclaimed one that already has a
  // country keeps it (the repository fills a NULL and never overwrites).
  if (check.state === 'unclaimed') {
    if (check.countryCode === null && setup.countryCode === null) {
      return { ok: false, error: COUNTRY_REQUIRED };
    }
    return {
      ok: true,
      target: {
        kind: 'existing',
        companyId: check.companyId,
        countryCode: check.countryCode === null ? setup.countryCode : null,
      },
      companyName: check.companyName,
      domainCheck: 'unclaimed_existing',
      domain: check.domain,
    };
  }
  if (setup.countryCode === null) return { ok: false, error: COUNTRY_REQUIRED };
  return {
    ok: true,
    target: {
      kind: 'new',
      companyName: setup.companyName,
      domain: check.state === 'personal' ? null : check.domain,
      countryCode: setup.countryCode,
    },
    companyName: setup.companyName,
    domainCheck: check.state,
    domain: check.domain,
  };
}

/** Naming a Balo owner follows assignOwner's rules: the capability, session and live (D8). */
async function mayNameOwner(user: SessionUser): Promise<boolean> {
  return (
    hasPlatformCapability(user, PLATFORM_CAPABILITIES.ASSIGN_ANY_REQUEST_OWNER) &&
    (await actorHoldsPlatformCapability(user.id, PLATFORM_CAPABILITIES.ASSIGN_ANY_REQUEST_OWNER))
  );
}

/** Refusals whose copy tells staff to check the email again — the UI resets its check on these. */
const RECHECK_REFUSALS: ReadonlySet<ProvisionClientRequestRefusal> = new Set([
  'domain_taken',
  'company_not_found',
]);

function refusalCopy(
  outcome: ProvisionClientRequestRefusal,
  context: { domain: string; companyName: string }
): string {
  switch (outcome) {
    case 'domain_taken':
      return `${context.domain} was just set up on Balo. Go back and check the email again.`;
    case 'company_has_members':
      return `${context.companyName} has people on Balo now, so their team raises this request.`;
    case 'company_not_found':
      return "That company can't be found any more. Check the email again.";
    case 'owner_not_staff':
      return "That person can't own requests. Choose another Balo owner.";
    default:
      return outcome satisfies never;
  }
}

async function raise(user: SessionUser, rawInput: unknown): Promise<SubmitRaisedRequestResult> {
  const parsed = parseRaisedInput(rawInput);
  if (!parsed.ok) return { success: false, error: parsed.error };
  const { setup, request, sharedDocumentKeys } = parsed;

  const resolved = await resolveTarget(user, setup);
  if (!resolved.ok) {
    return resolved.recheck === true
      ? { success: false, error: resolved.error, recheck: true }
      : { success: false, error: resolved.error };
  }

  if (setup.baloOwnerUserId !== null && !(await mayNameOwner(user))) {
    return { success: false, error: CLIENT_PROVISIONER_DENIED };
  }

  // Every uploaded file fed the brief, but only the ones ticked "Share with the expert and client"
  // are persisted. A private file gets no `project_request_documents` row, which is what lets the
  // retention sweep delete it. The split happens BEFORE the scope check so that check covers
  // exactly what is persisted, and a swept private file cannot block the submit.
  const { shared: sharedDocuments, privateCount } = splitDocumentsBySharing(
    request.documents,
    sharedDocumentKeys
  );

  // Documents were presigned under the STAFF member's own session prefix (D6), so the scope check
  // is against the session, exactly like the client panel's submit.
  const prepared = await prepareProjectRequestSubmission(
    { userId: user.id, companyId: user.companyId },
    { ...request, documents: sharedDocuments }
  );
  if (!prepared.ok) return { success: false, error: prepared.error };

  const result = await clientProvisioningRepository.provisionClientRequest({
    actorUserId: user.id,
    target: resolved.target,
    contact: {
      email: setup.contactEmail,
      firstName: setup.contactFirstName,
      lastName: setup.contactLastName,
      jobTitle: setup.contactJobTitle,
    },
    baloOwnerUserId: setup.baloOwnerUserId,
    request: {
      request: {
        sendTo: 'match',
        expertProfileId: null,
        status: 'requested',
        source: request.source,
        title: request.title,
        description: prepared.safeHtml,
        budgetMinCents: request.budgetMinCents,
        budgetMaxCents: request.budgetMaxCents,
        budgetCurrency: 'aud',
        baloFeeBps: DEFAULT_BALO_FEE_BPS,
        timeline: request.timeline,
        sourceCaseId: null,
      },
      tagIds: request.tagIds,
      productIds: request.productIds,
      documents: sharedDocuments.map((d) => ({
        r2Key: d.r2Key,
        fileName: d.fileName,
        contentType: d.contentType,
        sizeBytes: d.sizeBytes,
      })),
    },
  });

  if (result.outcome !== 'created') {
    log.warn('Client setup refused', {
      actorUserId: user.id,
      outcome: result.outcome,
      domain: resolved.domain,
    });
    const error = refusalCopy(result.outcome, {
      domain: resolved.domain,
      companyName: resolved.companyName,
    });
    return RECHECK_REFUSALS.has(result.outcome)
      ? { success: false, error, recheck: true }
      : { success: false, error };
  }

  log.info('Client set up and request raised', {
    actorUserId: user.id,
    companyId: result.companyId,
    projectRequestId: result.projectRequestId,
    domainCheck: resolved.domainCheck,
    inviteRole: result.inviteRole,
    companyProvisioned: resolved.target.kind === 'new',
    countryCode: resolved.target.countryCode,
    documentsShared: sharedDocuments.length,
    documentsPrivate: privateCount,
  });
  if (result.countrySet && resolved.target.countryCode !== null) {
    trackServerAndFlush(COMPANY_SERVER_EVENTS.COUNTRY_SET, {
      source: 'staff_setup',
      country_code: resolved.target.countryCode,
      company_id: result.companyId,
      distinct_id: user.id,
    });
  }
  trackServerAndFlush(CLIENT_SETUP_SERVER_EVENTS.COMPLETED, {
    domain_check: resolved.domainCheck,
    has_job_title: setup.contactJobTitle !== null,
    project_request_id: result.projectRequestId,
    documents_shared: sharedDocuments.length,
    documents_private: privateCount,
    distinct_id: user.id,
  });

  // The one publish: the staff-only owner notice, and only when the owner is someone else. Nothing
  // reaches the client — no invite email, no match-requested event (D7).
  if (
    setup.baloOwnerUserId !== null &&
    setup.baloOwnerUserId !== user.id &&
    result.ownerAssignAuditId !== null
  ) {
    runAssignOwnerFanout({
      correlationId: result.ownerAssignAuditId,
      projectRequestId: result.projectRequestId,
      newOwnerUserId: setup.baloOwnerUserId,
      assignedByUserId: user.id,
      title: request.title,
      clientCompanyName: resolved.companyName,
    });
  }

  // BAL-726 — a request raised for a client always teaches the starters, whoever raised it.
  queueRequestStarterMatch(result.projectRequestId);

  revalidatePath('/projects');
  return { success: true, projectRequestId: result.projectRequestId };
}

/**
 * Staff raise a client's first request before the client is on Balo. One repository transaction
 * writes the company (or joins an unclaimed one), its domain, the contact's UNSENT invite, the
 * request and the Balo owner. Nothing is sent to the client.
 *
 * `companyId` and `createdByUserId` are never client input: the company comes from the re-run
 * domain check, the creator is the staff session.
 */
export async function submitRaisedProjectRequestAction(input: {
  setup: ClientSetupInput;
  request: RawProjectRequestInput;
  sharedDocumentKeys?: readonly string[];
}): Promise<SubmitRaisedRequestResult> {
  const auth = await requireClientProvisioner();
  if (!auth.ok) return { success: false, error: auth.error };

  try {
    return await raise(auth.user, input);
  } catch (error) {
    log.error('Raised project request failed', {
      actorUserId: auth.user.id,
      error: error instanceof Error ? error.message : String(error),
      stack: error instanceof Error ? error.stack : undefined,
    });
    return { success: false, error: SUBMIT_GENERIC_ERROR };
  }
}
