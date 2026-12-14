'use client';

import { useCallback, useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import * as Sentry from '@sentry/nextjs';
import { toast } from 'sonner';
import type { BookableStepsSurface } from '@balo/shared/experts';
import { Button } from '@/components/ui/button';
import { CalendarO365GuidanceModal } from '@/app/(dashboard)/expert/settings/_components/calendar-o365-guidance-modal';
import { initiateCalendarConnectAction } from '@/app/(dashboard)/expert/settings/_actions/initiate-calendar-connect';
import {
  PROVIDER_META,
  PROVIDER_ORDER,
} from '@/app/(dashboard)/expert/settings/_lib/calendar-providers';
import type { CalendarProvider } from '@/app/(dashboard)/expert/settings/_types/calendar';
import { track, CALENDAR_EVENTS } from '@/lib/analytics';

interface CalendarStepButtonsProps {
  readonly surface: BookableStepsSurface;
  /** The page the OAuth callback returns to. `null` lands on Settings → Schedule. */
  readonly returnTo: string | null;
  /** `reconnect` when an existing connection has broken; analytics only. */
  readonly source: 'first_connect' | 'reconnect';
}

/**
 * BAL-706 — the two provider buttons of the calendar step. Google goes straight to OAuth;
 * Microsoft shows the admin-approval guidance first. Both leave the page by navigating the same
 * tab, and the callback brings the expert back to `returnTo`.
 */
export function CalendarStepButtons({
  surface,
  returnTo,
  source,
}: Readonly<CalendarStepButtonsProps>): React.JSX.Element {
  const [pending, setPending] = useState<CalendarProvider | null>(null);
  const [guidanceOpen, setGuidanceOpen] = useState(false);

  // Coming back from the provider with the browser's back button restores this page from the
  // bfcache with `pending` still set, which would leave every button disabled.
  useEffect(() => {
    const handlePageShow = (event: PageTransitionEvent): void => {
      if (event.persisted) setPending(null);
    };
    globalThis.addEventListener('pageshow', handlePageShow);
    return () => globalThis.removeEventListener('pageshow', handlePageShow);
  }, []);

  const connect = useCallback(
    async (provider: CalendarProvider): Promise<void> => {
      setPending(provider);
      track(CALENDAR_EVENTS.CONNECT_INITIATED, { provider, source, surface });
      try {
        const result = await initiateCalendarConnectAction(provider, returnTo ?? undefined);
        if (result.success && result.connectUrl) {
          globalThis.location.href = result.connectUrl;
          return;
        }
        toast.error(result.error ?? 'Failed to initiate calendar connection');
      } catch (error: unknown) {
        Sentry.captureException(error);
        toast.error('Failed to initiate calendar connection');
      }
      setPending(null);
    },
    [surface, returnTo, source]
  );

  const handleClick = useCallback(
    (provider: CalendarProvider): void => {
      if (provider === 'microsoft') {
        track(CALENDAR_EVENTS.O365_GUIDANCE_SHOWN, {});
        setGuidanceOpen(true);
        return;
      }
      void connect(provider);
    },
    [connect]
  );

  const handleGuidanceContinue = useCallback((): void => {
    track(CALENDAR_EVENTS.O365_GUIDANCE_CONTINUED, {});
    setGuidanceOpen(false);
    void connect('microsoft');
  }, [connect]);

  const handleGuidanceCancel = useCallback((): void => {
    track(CALENDAR_EVENTS.O365_GUIDANCE_CANCELLED, {});
    setGuidanceOpen(false);
  }, []);

  return (
    <>
      <div className="mt-3 flex flex-wrap gap-2">
        {PROVIDER_ORDER.map((provider) => {
          const { Icon, label } = PROVIDER_META[provider];
          const isPending = pending === provider;
          return (
            <Button
              key={provider}
              type="button"
              variant="outline"
              className="min-h-11 gap-2"
              disabled={pending !== null}
              onClick={() => handleClick(provider)}
            >
              {isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Icon size={18} />}
              {label}
            </Button>
          );
        })}
      </div>
      <CalendarO365GuidanceModal
        open={guidanceOpen}
        onContinue={handleGuidanceContinue}
        onCancel={handleGuidanceCancel}
      />
    </>
  );
}
