'use server';

import 'server-only';

import { companiesRepository, usersRepository } from '@balo/db';
import { classifyEmailDomain, extractEmailDomain } from '@balo/shared/domains';
import { getSession } from '@/lib/auth/session';
import { accountRefusalFor } from '@/lib/auth/account-liveness';
import { companyWorkspaceSchema } from '@/lib/auth/company-name-schema';
import { type AuthResult } from '@/lib/auth/errors';
import { publishNotificationEvent } from '@/lib/notifications/publish';
import { emitOrgCreatedAtIntent } from '@/lib/analytics/org-intent';
import { trackServerAndFlush, COMPANY_SERVER_EVENTS } from '@/lib/analytics/server';
import { log } from '@/lib/logging';
import { hasCapability, CAPABILITIES } from '@/lib/authz';

interface NameWorkspaceResult {
  redirectTo: string;
}

const RETRYABLE_ERROR = "We couldn't save that just now. Please try again.";

interface ResolveWorkspaceNameInput {
  userId: string;
  companyId: string;
  email: string;
  emailVerified: boolean;
  companyName: string;
  countryCode: string;
}

type ResolveWorkspaceNameOutcome = { ok: true; name: string } | { ok: false; error: string };

/**
 * BAL-369 / ADR-1038 — decide whether this Intent-step workspace becomes a typed
 * ORGANIZATION (corporate + verified email) or stays a renamed personal workspace
 * (freemail / unverified / agency-owned domain), and perform the write. Extracted from
 * the Server Action so the action body stays within the cognitive-complexity budget;
 * throws propagate to the action's outer try/catch (a genuine DB failure still becomes
 * the retryable error). Returns the resolved company name, or a retryable error only on a
 * transient release race (the domain slot was freed mid-op and nothing was written).
 */
async function resolveWorkspaceName(
  input: ResolveWorkspaceNameInput
): Promise<ResolveWorkspaceNameOutcome> {
  const domainClass = classifyEmailDomain(input.email);
  const isCorporateVerified = domainClass === 'corporate' && input.emailVerified;
  // Corporate ⇒ non-null; guard anyway (a blocked/unusable domain classifies freemail).
  const domain = isCorporateVerified ? extractEmailDomain(input.email) : null;

  if (domain === null) {
    // Freemail / unverified (or corporate with no usable domain) → stay personal.
    const renamed = await companiesRepository.updateNameAndCountry(input.companyId, {
      name: input.companyName,
      countryCode: input.countryCode,
    });
    return { ok: true, name: renamed.name };
  }

  const result = await companiesRepository.promoteToOrganization({
    companyId: input.companyId,
    name: input.companyName,
    domain,
    countryCode: input.countryCode,
    actorUserId: input.userId,
  });

  if (result.outcome === 'domain_conflict_retryable') {
    // Transient race only: the domain slot was freed mid-op (concurrent soft-delete),
    // so a retry legitimately re-attempts the claim. Nothing was written.
    return { ok: false, error: RETRYABLE_ERROR };
  }

  if (result.outcome === 'promoted') {
    // Analytics, post-commit — a typed org was instantiated at Intent.
    emitOrgCreatedAtIntent('company', 'corporate', input.userId);
    // Notification engine, post-commit, best-effort, dedup on companyId. Rule +
    // template deferred to S3/BAL-371 → publishing now is a correct no-op.
    publishNotificationEvent('company.provisioned', {
      correlationId: result.company.id,
      companyId: result.company.id,
      ownerUserId: input.userId,
    }).catch(() => {
      // publishNotificationEvent logs internally
    });
    return { ok: true, name: result.company.name };
  }

  // domain_conflict_same_type (a live COMPANY owns the domain — retry is futile) OR
  // domain_conflict_other_type (a live AGENCY owns it) → complete onboarding NON-BLOCKED
  // as a personal workspace. The domain stays with its rightful live owner; the user
  // reaches that org later via JOIN or admin reassignment (BAL-347). No new code here.
  const renamed = await companiesRepository.updateNameAndCountry(input.companyId, {
    name: input.companyName,
    countryCode: input.countryCode,
  });
  return { ok: true, name: renamed.name };
}

/**
 * BAL-350 CLIENT terminal of onboarding, extended by BAL-369 / ADR-1038 and BAL-712 (the required
 * company country, persisted on both the rename and the promote arm)
 * ("Organizations by Default"). Validates the workspace name, then — at this Intent
 * step — either PROMOTES the personal workspace into a typed ORGANIZATION (corporate
 * + verified email) or renames it as a personal workspace (freemail / unverified).
 * Marks onboarding complete in client mode and refreshes the session's cached company
 * name. A NEW dedicated action (not an extension of `completeOnboardingAction`) so the
 * untouched expert terminal stays byte-for-byte identical.
 *
 * Uses `getSession()` (not `requireUser()`, which throws on a MISSING user) so an
 * unauthenticated call returns a typed `AuthResult` error instead of throwing. The
 * caller (company step) also validates the name client-side; this re-validates
 * server-side. Authoritative identity (email + verified flag) is RE-READ from the DB
 * (`usersRepository.findById`), never trusted from the session/client. Never throws to
 * the client — always returns the `AuthResult` shape.
 */
export async function nameWorkspaceAndCompleteAction(
  companyName: string,
  countryCode: string
): Promise<AuthResult<NameWorkspaceResult>> {
  // BAL-568 — ACCOUNT LIVENESS against the LIVE row, ABOVE THE PARSE (R9; fix round 1, F4). One of
  // the bounded `getSession()`-only set — see `complete-onboarding.ts` for the full reasoning,
  // including why this is `accountRefusalFor` rather than `assertAccountLive`.
  const session = await getSession();
  if (!session?.user?.id) {
    return { success: false, error: 'Unauthorized' };
  }
  if ((await accountRefusalFor(session.user.id, { path: 'action', emit: true })) !== null) {
    return { success: false, error: 'Unauthorized' };
  }

  const parsed = companyWorkspaceSchema.safeParse({ companyName, countryCode });
  if (!parsed.success) {
    return {
      success: false,
      error: parsed.error.issues[0]?.message ?? 'Enter a name for your workspace',
    };
  }

  if (session.user.onboardingCompleted) {
    return { success: false, error: 'Onboarding already completed' };
  }
  try {
    // Least-privilege: only a member holding `manage_members` (owner/admin) may rename or
    // promote the company. At onboarding the personal workspace was created with the user as
    // owner and `companyId` is server-derived, never client input, so this is defense-in-depth
    // against non-owner memberships (BAL-371 domain joins). Inside the try so a membership read
    // failure takes the retryable path instead of throwing.
    const canManage = await hasCapability(session.user, CAPABILITIES.MANAGE_MEMBERS, {
      companyId: session.user.companyId,
    });
    if (!canManage) {
      return { success: false, error: 'Unauthorized' };
    }

    // Authoritative identity re-read — email + verified flag come from the DB, never
    // the session copy, so the corporate-domain gate reflects real state.
    const dbUser = await usersRepository.findById(session.user.id);
    if (dbUser === undefined) {
      return { success: false, error: RETRYABLE_ERROR };
    }

    const resolved = await resolveWorkspaceName({
      userId: session.user.id,
      companyId: session.user.companyId,
      email: dbUser.email,
      emailVerified: dbUser.emailVerified === true,
      companyName: parsed.data.companyName,
      countryCode: parsed.data.countryCode,
    });
    if (!resolved.ok) {
      return { success: false, error: resolved.error };
    }
    const resolvedCompanyName = resolved.name;

    await usersRepository.update(session.user.id, {
      activeMode: 'client',
      onboardingCompleted: true,
    });

    session.user.activeMode = 'client';
    session.user.onboardingCompleted = true;
    session.user.companyName = resolvedCompanyName; // fresh (promoted org, or renamed personal)

    // BAL-494 / ADR-1053 — a rename/promote here is the ONE case where a company's NAME
    // changes without a workspace switch, so `activeWorkspace` must be patched alongside
    // `companyName`. Drift's key comparison cannot see a rename (keys are compared, names are
    // not, on purpose); drift's PROJECTION comparison can, but only on the next render — this
    // keeps the session honest immediately. Only the pointer's `name` is patched: the sealed
    // value is a narrow `ActiveWorkspacePointer` (BAL-507), never the full list (cookie budget
    // — see `SessionUser`), and the list is re-derived per request regardless. Defensive:
    // pre-BAL-494 sessions that reach onboarding mid-flight carry no `activeWorkspace` yet.
    const { activeWorkspace, companyId } = session.user;
    if (activeWorkspace?.type === 'company' && activeWorkspace.companyId === companyId) {
      session.user.activeWorkspace = { ...activeWorkspace, name: resolvedCompanyName };
    }

    await session.save();

    trackServerAndFlush(COMPANY_SERVER_EVENTS.COUNTRY_SET, {
      source: 'onboarding',
      country_code: parsed.data.countryCode,
      company_id: companyId,
      distinct_id: session.user.id,
    });

    return { success: true, data: { redirectTo: '/dashboard' } };
  } catch (error) {
    log.error('Failed to name workspace and complete onboarding', {
      userId: session.user.id,
      companyId: session.user.companyId,
      error: error instanceof Error ? error.message : String(error),
      stack: error instanceof Error ? error.stack : undefined,
    });
    return { success: false, error: RETRYABLE_ERROR };
  }
}
