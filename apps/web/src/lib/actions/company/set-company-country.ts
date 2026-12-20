'use server';

import 'server-only';

import { z } from 'zod';
import { revalidatePath } from 'next/cache';
import { companiesRepository } from '@balo/db';
import { requireOnboardedUser } from '@/lib/auth/session';
import { log } from '@/lib/logging';
import { hasCapability, CAPABILITIES } from '@/lib/authz';
import { isImpersonatedSession } from '@/lib/auth/impersonation';
import { trackServerAndFlush, COMPANY_SERVER_EVENTS } from '@/lib/analytics/server';
import { companyCountryCodeSchema } from '@/lib/company/company-country';

const setCompanyCountrySchema = z.object({
  companyId: z.uuid(),
  countryCode: companyCountryCodeSchema,
  source: z.enum(['settings', 'proposal_prompt']),
});

type SetCompanyCountryActionResult = { success: true } | { success: false; error: string };

/**
 * Set or change a company's country after onboarding (BAL-712, ADR-1066) — from
 * `/settings/company` or the proposal's "Add country" prompt. One capability for every
 * post-onboarding edit: `MANAGE_BILLING` on the company (ADR-1029), resolved here per call.
 * The write is a no-op when the country is unchanged; the analytics event, log and revalidate
 * fire only on a real change.
 *
 * Under an impersonated session the audit row names the impersonated user as actor; the
 * impersonating staff member's id rides into the audit metadata and the `log.info` line.
 */
export async function setCompanyCountryAction(input: {
  companyId: string;
  countryCode: string;
  source: 'settings' | 'proposal_prompt';
}): Promise<SetCompanyCountryActionResult> {
  let session;
  try {
    session = await requireOnboardedUser();
  } catch {
    return { success: false, error: 'You must be signed in to do this.' };
  }

  const parsed = setCompanyCountrySchema.safeParse(input);
  if (!parsed.success) {
    return {
      success: false,
      error: parsed.error.issues[0]?.message ?? 'Invalid request.',
    };
  }
  const { companyId, countryCode, source } = parsed.data;

  const allowed = await hasCapability(session, CAPABILITIES.MANAGE_BILLING, { companyId });
  if (!allowed) {
    return {
      success: false,
      error: 'Only a company owner or admin can change the country.',
    };
  }

  try {
    const result = await companiesRepository.setCountry({
      companyId,
      countryCode,
      actorUserId: session.id,
      ...(isImpersonatedSession(session) && { impersonatorUserId: session.impersonatorUserId }),
    });

    if (result.outcome === 'company_not_found') {
      return { success: false, error: 'Company not found.' };
    }

    if (result.outcome === 'changed') {
      trackServerAndFlush(COMPANY_SERVER_EVENTS.COUNTRY_SET, {
        source,
        country_code: result.to,
        company_id: companyId,
        distinct_id: session.id,
      });
      log.info('Company country set', {
        companyId,
        from: result.from,
        to: result.to,
        source,
        actorUserId: session.id,
        ...(isImpersonatedSession(session) && { impersonatorUserId: session.impersonatorUserId }),
      });
      revalidatePath('/settings/company');
    }

    return { success: true };
  } catch (error) {
    log.error('Failed to set company country', {
      companyId,
      source,
      actorUserId: session.id,
      error: error instanceof Error ? error.message : String(error),
      stack: error instanceof Error ? error.stack : undefined,
    });
    return { success: false, error: 'Could not save the country. Please try again.' };
  }
}
