'use server';
import 'server-only';

import { isAllowedCalendarReturnPath } from '@balo/shared/calendar';
import { withAuth } from '@/lib/auth/with-auth';
import { log } from '@/lib/logging';
import { calendarApiFetch } from '../_lib/calendar-api';
import { setCalendarConnectNonceCookie } from '../_lib/calendar-connect-cookie';
import type { CalendarProvider } from '../_types/calendar';

export interface InitiateCalendarConnectResult {
  success: boolean;
  connectUrl?: string;
  error?: string;
}

export const initiateCalendarConnectAction = withAuth(
  async (
    session,
    provider: CalendarProvider,
    returnTo?: string
  ): Promise<InitiateCalendarConnectResult> => {
    const expertProfileId = session.user.expertProfileId;
    if (!expertProfileId) {
      return { success: false, error: 'No expert profile found' };
    }

    // BAL-706 — where the OAuth callback sends the expert back to. Only the allow-listed project
    // and case paths travel; anything else is dropped and the callback lands on Settings.
    let allowedReturnTo: string | undefined;
    if (returnTo !== undefined) {
      if (typeof returnTo === 'string' && isAllowedCalendarReturnPath(returnTo)) {
        allowedReturnTo = returnTo;
      } else {
        log.warn('Calendar connect returnTo rejected', { userId: session.user.id });
      }
    }

    try {
      const data = await calendarApiFetch<{ authUrl: string; nonce: string }>(
        '/api/calendar/connect',
        {
          method: 'POST',
          body: JSON.stringify({ expertProfileId, provider, returnTo: allowedReturnTo }),
        }
      );

      // BAL-396 fix round, Finding 1 — bind this connect attempt to the browser that started
      // it, before the browser ever leaves for the vendor's OAuth page. Scoped by `provider`
      // (round 2, Finding 5) so an interleaved connect for the other provider cannot clobber it.
      await setCalendarConnectNonceCookie(data.nonce, provider);

      log.info('Calendar connect initiated', {
        userId: session.user.id,
        expertProfileId,
        provider,
        returnTo: allowedReturnTo,
      });

      return { success: true, connectUrl: data.authUrl };
    } catch (error: unknown) {
      log.error('Failed to initiate calendar connect', {
        userId: session.user.id,
        expertProfileId,
        provider,
        error: error instanceof Error ? error.message : String(error),
        stack: error instanceof Error ? error.stack : undefined,
      });
      return { success: false, error: 'Failed to initiate calendar connection' };
    }
  }
);
