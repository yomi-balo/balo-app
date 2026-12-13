'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { toast } from 'sonner';
import type { BookableStepKey, BookableStepsSurface } from '@balo/shared/experts';
import {
  PROVIDER_META,
  isCalendarProvider,
} from '@/app/(dashboard)/expert/settings/_lib/calendar-providers';
import type { CalendarProvider } from '@/app/(dashboard)/expert/settings/_types/calendar';
import { track, EXPERT_SETUP_EVENTS } from '@/lib/analytics';
import type { BookableStepsView } from '@/lib/expert/bookable-steps';

export interface JustConnected {
  readonly provider: CalendarProvider | undefined;
  /** The connection exists but is still being set up, so the calendar step is not yet done. */
  readonly syncPending: boolean;
}

interface UseBookableStepsInput {
  readonly view: BookableStepsView;
  readonly surface: BookableStepsSurface;
  /** Fires once, the first time the block is visible with a step still missing. */
  readonly onShown?: () => void;
  /** Fires when a step is completed on this page (phone verified, or a calendar connected). */
  readonly onStepCompleted?: (step: BookableStepKey) => void;
}

export interface BookableStepsState {
  readonly visible: boolean;
  readonly justVerifiedPhone: string | null;
  readonly justConnected: JustConnected | null;
  readonly editingPhone: boolean;
  readonly setEditingPhone: (editing: boolean) => void;
  readonly markPhoneVerified: (e164: string) => void;
}

const ADMIN_APPROVAL_MESSAGE =
  'Your Microsoft 365 admin needs to approve Balo first. Ask them, then connect again — or use a Google calendar.';
const SIGN_IN_FAILED_MESSAGE = "That sign-in didn't finish — nothing changed.";

/**
 * BAL-706 — state for the shared "Before you send" steps block. It consumes the one-shot
 * `?calendar_*` params an OAuth return leaves on the page (toast, then strip them), tracks what
 * the expert completed on this page, and reports when the block first shows something to do.
 */
export function useBookableSteps({
  view,
  surface,
  onShown,
  onStepCompleted,
}: Readonly<UseBookableStepsInput>): BookableStepsState {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();

  const [justVerifiedPhone, setJustVerifiedPhone] = useState<string | null>(null);
  const [justConnected, setJustConnected] = useState<JustConnected | null>(null);
  const [editingPhone, setEditingPhone] = useState(false);
  const consumedReturnRef = useRef(false);
  const shownRef = useRef(false);

  // The OAuth return is claimed before anything else runs, so a second effect pass (StrictMode,
  // or a re-render handing back a fresh `searchParams`) can never toast twice.
  useEffect(() => {
    if (consumedReturnRef.current) return;
    const connected = searchParams.get('calendar_connected');
    const errorCode = searchParams.get('calendar_error');
    if (connected === null && errorCode === null) return;
    consumedReturnRef.current = true;

    if (connected === 'true') {
      const providerParam = searchParams.get('calendar_provider');
      const provider = isCalendarProvider(providerParam) ? providerParam : undefined;
      const syncPending = searchParams.get('calendar_status') === 'SYNC_PENDING';

      if (syncPending) {
        toast.warning("Connected — we're still setting up this calendar.");
      } else {
        toast.success(
          provider ? `${PROVIDER_META[provider].label} connected` : 'Calendar connected'
        );
      }
      setJustConnected({ provider, syncPending });
      onStepCompleted?.('calendar');
    } else if (errorCode !== null) {
      toast.error(
        errorCode === 'o365_admin_approval' ? ADMIN_APPROVAL_MESSAGE : SIGN_IN_FAILED_MESSAGE
      );
    }

    router.replace(pathname, { scroll: false });
    router.refresh();
  }, [searchParams, pathname, router, onStepCompleted]);

  const markPhoneVerified = useCallback(
    (e164: string): void => {
      setJustVerifiedPhone(e164);
      setEditingPhone(false);
      toast.success('Mobile verified');
      router.refresh();
      onStepCompleted?.('phone');
    },
    [router, onStepCompleted]
  );

  const visible = view.missing.length > 0 || justVerifiedPhone !== null || justConnected !== null;

  useEffect(() => {
    if (shownRef.current || !visible || view.missing.length === 0) return;
    shownRef.current = true;
    track(EXPERT_SETUP_EVENTS.BOOKABLE_STEPS_SHOWN, { surface, missing: [...view.missing] });
    onShown?.();
  }, [visible, view.missing, surface, onShown]);

  return {
    visible,
    justVerifiedPhone,
    justConnected,
    editingPhone,
    setEditingPhone,
    markPhoneVerified,
  };
}
