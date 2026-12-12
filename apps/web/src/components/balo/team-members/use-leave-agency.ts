'use client';

import { useCallback, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import * as Sentry from '@sentry/nextjs';
import { toast } from 'sonner';
import { clearSignedInClientState } from '@/components/layout/use-logout';
import { LEAVE_FAILED_ERROR } from '@/lib/actions/team-members/member-action-errors';
import { leaveAgency } from '@/lib/actions/team-members/leave-agency';
import { analytics } from '@/lib/analytics';
import type { TeamMembersDto } from '@/lib/team-members/types';

type AgencyScope = Pick<TeamMembersDto, 'partyId' | 'partyName'>;

/** Where the session-sync route lands a visitor whose login just retired. */
const SIGNED_OUT_URL = '/api/auth/session-sync?returnTo=/login';

interface LeaveAgency {
  /** True while the leave confirm is open. */
  confirming: boolean;
  /** Open the confirm. */
  ask: () => void;
  /** Close the confirm without leaving ("Stay at {agency}"). */
  keep: () => void;
  leave: () => void;
  leaving: boolean;
  /** True after a leave failed (refusal or throw), until the confirm is opened again. */
  failed: boolean;
}

/**
 * The viewer leaving their own agency (BAL-685). When the login retires with the membership the
 * session is over: client state is cleared, analytics reset, and the page hands off to
 * session-sync, which lands on /login. There is no toast then, because the page unloads. A leaver
 * who keeps their login stays signed in and goes to the dashboard. A refusal or a throw closes
 * the confirm, toasts and sets `failed` so focus can return to the row's role control; a ref
 * guards a double click, so one leave is one call. While the page is navigating away the
 * confirm stays busy: the guard and the spinner are not released.
 */
export function useLeaveAgency({ partyId, partyName }: Readonly<AgencyScope>): LeaveAgency {
  const router = useRouter();
  const [confirming, setConfirming] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const inFlight = useRef(false);

  const ask = useCallback(() => {
    setFailed(false);
    setConfirming(true);
  }, []);
  const keep = useCallback(() => setConfirming(false), []);

  /** Resolves true when the page is navigating away, so the caller keeps the confirm busy. */
  const run = useCallback(async (): Promise<boolean> => {
    let navigating = false;
    try {
      const result = await leaveAgency({ agencyId: partyId });
      if (!result.success) {
        setFailed(true);
        toast.error(result.error);
        router.refresh();
        return false;
      }
      if (result.signedOut) {
        clearSignedInClientState();
        analytics.reset();
        globalThis.location.assign(SIGNED_OUT_URL);
        navigating = true;
        return true;
      }
      if (result.left) {
        toast.success(`You left ${partyName}`);
        router.push('/dashboard');
        return false;
      }
      toast.success(`You're already off ${partyName}`);
      router.refresh();
    } catch (error) {
      setFailed(true);
      Sentry.captureException(error);
      toast.error(LEAVE_FAILED_ERROR);
    } finally {
      if (!navigating) setConfirming(false);
    }
    return navigating;
  }, [partyId, partyName, router]);

  const leave = useCallback(() => {
    if (inFlight.current) return;
    inFlight.current = true;
    setLeaving(true);
    run()
      .catch((error: unknown) => {
        Sentry.captureException(error);
        return false;
      })
      .then((navigating) => {
        if (navigating) return;
        inFlight.current = false;
        setLeaving(false);
      })
      .catch((error: unknown) => Sentry.captureException(error));
  }, [run]);

  return { confirming, ask, keep, leave, leaving, failed };
}
