'use server';

import 'server-only';

import { redirect } from 'next/navigation';
import { getSession } from '../session';
import { isValidReturnTo } from '../route-config';
import { log } from '@/lib/logging';

/**
 * Destroys the session and leaves. With a `returnTo` the visitor lands on the sign-in page,
 * which carries them back there after they sign in (the invite accept screen's "Sign out and
 * switch account"); otherwise home.
 *
 * A Server Action is a POST-addressable endpoint, so `returnTo` arrives untyped from anywhere. It
 * is used only when it is a string the shared open-redirect guard accepts; anything else falls
 * back to `/`.
 */
export async function logoutAction(returnTo?: unknown): Promise<void> {
  const session = await getSession();
  const userId = session.user?.id;
  session.destroy();

  log.info('User signed out', { userId });

  if (typeof returnTo === 'string' && isValidReturnTo(returnTo)) {
    redirect(`/login?returnTo=${encodeURIComponent(returnTo)}`);
  }

  redirect('/');
}
