'use client';

import { useCallback, useEffect, useState } from 'react';
import * as Sentry from '@sentry/nextjs';
import { loadCompanyInviteComposer } from '@/lib/actions/team-members/load-company-invite-composer';
import type { InviteComposerData } from '@/lib/team-members/types';

interface UseCompanyInviteComposerResult {
  /** What the invite composer needs, or `null` while loading or when the viewer can't invite. */
  invites: InviteComposerData | null;
  /** Record the addresses just sent, so sending one of them again is refused inline. */
  markSent: (emails: readonly string[]) => void;
}

/**
 * Loads the company's invite-composer data once, when `active` turns true (the request-sent step),
 * and resets when it turns false. The panel is mounted on many surfaces, so nothing loads on mount.
 */
export function useCompanyInviteComposer(active: boolean): UseCompanyInviteComposerResult {
  const [invites, setInvites] = useState<InviteComposerData | null>(null);

  useEffect(() => {
    if (!active) {
      setInvites(null);
      return;
    }
    let cancelled = false;
    loadCompanyInviteComposer().then(
      (data) => {
        if (!cancelled) setInvites(data);
      },
      (error: unknown) => {
        Sentry.captureException(error);
      }
    );
    return () => {
      cancelled = true;
    };
  }, [active]);

  const markSent = useCallback((emails: readonly string[]): void => {
    setInvites((current) => {
      if (current === null) return current;
      const waiting = new Set(current.waitingEmails);
      for (const email of emails) waiting.add(email);
      return { ...current, waitingEmails: [...waiting] };
    });
  }, []);

  return { invites, markSent };
}
