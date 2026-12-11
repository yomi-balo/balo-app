'use server';
import 'server-only';

import { z } from 'zod';
import { canRaiseRequestForCompany } from '@/lib/authz/raise-request-for-company';
import { trackServerAndFlush, CLIENT_SETUP_SERVER_EVENTS } from '@/lib/analytics/server';
import { lookupHrefFor, type ClientSetupDomainCheck } from '@/lib/client-setup/classify-domain';
import { loadClientSetupDomainCheck } from '@/lib/client-setup/load-domain-check';
import type { CheckClientDomainResult } from '@/lib/client-setup/types';
import type { SessionUser } from '@/lib/auth/session';
import { log } from '@/lib/logging';
import { requireClientProvisioner } from './_shared/require-client-provisioner';

const inputSchema = z.object({ email: z.string().trim().toLowerCase().pipe(z.email().max(254)) });

/**
 * An unclaimed company is only claimable while `canRaiseRequestForCompany` agrees; when it no
 * longer does (someone joined since the check) the form must stop, exactly like a company with
 * members.
 */
async function demoteIfNotRaisable(
  user: SessionUser,
  check: ClientSetupDomainCheck
): Promise<ClientSetupDomainCheck> {
  if (check.state !== 'unclaimed') return check;
  if (await canRaiseRequestForCompany(user, check.companyId)) return check;
  return {
    state: 'on_balo',
    domain: check.domain,
    partyType: 'company',
    partyName: check.companyName,
    memberCount: 0,
    lookupHref: lookupHrefFor(check.companyName),
  };
}

/**
 * Staff check, on email blur, what is already on Balo for the contact's domain. Read-only: nothing
 * is written. The submit re-runs the same check on the server, so this result is advice for the
 * form, never an authority.
 */
export async function checkClientSetupDomainAction(input: {
  email: string;
}): Promise<CheckClientDomainResult> {
  const auth = await requireClientProvisioner();
  if (!auth.ok) return { ok: false, reason: 'denied' };

  const parsed = inputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, reason: 'invalid_email' };

  try {
    const loaded = await loadClientSetupDomainCheck(parsed.data.email);
    if (loaded === null) return { ok: false, reason: 'invalid_email' };

    const check = await demoteIfNotRaisable(auth.user, loaded);
    if (check.state === 'on_balo') {
      trackServerAndFlush(CLIENT_SETUP_SERVER_EVENTS.BLOCKED_EXISTING_COMPANY, {
        party_type: check.partyType,
        distinct_id: auth.user.id,
      });
    }
    return { ok: true, check };
  } catch (error) {
    log.error('Client setup domain check failed', {
      actorUserId: auth.user.id,
      error: error instanceof Error ? error.message : String(error),
      stack: error instanceof Error ? error.stack : undefined,
    });
    return { ok: false, reason: 'failed' };
  }
}
