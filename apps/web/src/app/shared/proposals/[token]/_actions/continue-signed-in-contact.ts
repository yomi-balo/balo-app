'use server';
import 'server-only';

import { z } from 'zod';
import type { ContactLanding } from '@balo/shared/project-requests';
import { usersRepository } from '@balo/db';
import { isImpersonatedSession } from '@/lib/auth/impersonation';
import { getSession, requireOnboardedUser } from '@/lib/auth/session';
import { log } from '@/lib/logging';
import { applyContactIntent } from '@/lib/proposal-contact/complete-contact-sign-in';
import {
  errorDetail,
  intentFor,
  landingSchema,
  refuse,
  timezoneSchema,
  tokenSchema,
  type ContactSignInRefusal,
} from '@/lib/proposal-contact/contact-sign-in-shared';
import { resolveLiveContactLink } from '@/lib/proposal-contact/resolve-contact-link';
import { contactLandingPath } from '@/lib/proposal-contact/return-to';

export type ContinueSignedInContactResult = { ok: true; redirectTo: string } | ContactSignInRefusal;

const continueSchema = z.object({
  token: tokenSchema,
  action: landingSchema,
  timezone: timezoneSchema,
});

/**
 * The contact already has a session: carry out the chosen action's landing, claiming the company
 * first when this account is the bound address. Under impersonation nothing is claimed.
 */
export async function continueSignedInContact(input: {
  token: string;
  action: ContactLanding;
  timezone?: string | null;
}): Promise<ContinueSignedInContactResult> {
  const parsed = continueSchema.safeParse(input);
  if (!parsed.success) return refuse('validation');
  const { token, action, timezone } = parsed.data;

  const sessionUser = await requireOnboardedUser().catch(() => null);
  if (sessionUser === null) return refuse('sign_in_required');

  try {
    const resolved = await resolveLiveContactLink(token);
    if (resolved === null) return refuse('link_not_active');
    const intent = intentFor(resolved, token, action, timezone);

    if (isImpersonatedSession(sessionUser)) {
      return {
        ok: true,
        redirectTo: contactLandingPath(action, intent.requestId, intent.relationshipId),
      };
    }

    const account = await usersRepository.findById(sessionUser.id);
    if (account === undefined) return refuse('sign_in_required');
    const redirectTo = await applyContactIntent({
      user: {
        id: account.id,
        email: account.email,
        timezone: account.timezone,
        onboardingCompleted: true,
      },
      sessionUser,
      session: await getSession(),
      intent,
      firstTime: false,
    });
    return { ok: true, redirectTo };
  } catch (error) {
    log.error('Contact continue failed', { userId: sessionUser.id, ...errorDetail(error) });
    return refuse('failed');
  }
}
