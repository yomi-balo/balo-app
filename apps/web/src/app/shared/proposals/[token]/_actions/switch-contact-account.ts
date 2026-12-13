'use server';
import 'server-only';

import { z } from 'zod';
import type { ContactLanding } from '@balo/shared/project-requests';
import { getSession } from '@/lib/auth/session';
import { log } from '@/lib/logging';
import {
  errorDetail,
  landingSchema,
  refuse,
  tokenSchema,
  type ContactSignInRefusal,
} from '@/lib/proposal-contact/contact-sign-in-shared';
import { contactStandingPath } from '@/lib/proposal-contact/return-to';

export type SwitchContactAccountResult = { ok: true; redirectTo: string } | ContactSignInRefusal;

const switchSchema = z.object({ token: tokenSchema, action: landingSchema });

/**
 * "Sign out and switch account" on the standing screen: end the session and return the shared page
 * for the same action, which opens that action's sign-in. The link is not looked up here; the page
 * re-resolves the token when it loads.
 */
export async function switchContactAccount(input: {
  token: string;
  action: ContactLanding;
}): Promise<SwitchContactAccountResult> {
  const parsed = switchSchema.safeParse(input);
  if (!parsed.success) return refuse('validation');
  const { token, action } = parsed.data;

  try {
    const session = await getSession();
    const userId = session.user?.id;
    session.destroy();
    log.info('User signed out', { userId, via: 'proposal_standing_screen' });
  } catch (error) {
    log.error('Contact account switch failed', errorDetail(error));
    return refuse('failed');
  }
  return { ok: true, redirectTo: contactStandingPath(token, action) };
}
