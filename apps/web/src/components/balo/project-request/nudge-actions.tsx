'use client';

import { useCallback, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { cn } from '@/lib/utils';
import { track, PROJECT_EVENTS } from '@/lib/analytics';
import type { RequestLens } from '@/lib/project-request/resolve-request-lens';
import { requestExploratoryMeetingAction } from '@/app/(dashboard)/projects/[requestId]/_actions/request-exploratory-meeting';
import { bookExploratoryMeetingAction } from '@/app/(dashboard)/projects/[requestId]/_actions/book-exploratory';
import type { PassableRelationshipStatus } from '@balo/shared/project-requests';
import { ExpertInviteDialog } from './expert-invite-dialog';
import { NUDGE_ICONS, type NudgeIconName } from './nudge-icons';
import { PassOnRequestDialog } from './pass-on-request-control';
import { useExpertProposeTimes, useExpertProposeTimesPending } from './expert-call-bridge';

/** What the `pass` CTA's confirm dialog needs — set only while the viewer's track is passable. */
export interface NudgePassContext {
  requestTitle: string;
  relationshipStatus: PassableRelationshipStatus;
}

export interface NudgeButtonDescriptor {
  label: string;
  /**
   * ⚠ A TOKEN, NOT A COMPONENT. This descriptor is built in a Server Component and handed
   * across the RSC boundary into this `'use client'` island; a Lucide icon is a `forwardRef`
   * object and crashed the render. See `./nudge-icons` for the full account.
   */
  icon: NudgeIconName;
  /**
   * Wires this button directly, overriding the `WIRED` lookup — for a cell the
   * `${lens}:${status}` key cannot single out (it is keyed by REQUEST status, so
   * two cells for one status would otherwise share wiring).
   */
  action?: WiredAction;
}

interface NudgeActionsProps {
  lens: RequestLens;
  status: string;
  requestId: string;
  /**
   * The viewer-expert's own relationship id (`ctx.relationshipId`) — required to
   * deep-link the `build-proposal` CTA to the composer. `null`/absent for the
   * client/admin lenses, which never reach that wired action.
   */
  viewerRelationshipId?: string | null;
  /** Enables the `pass` CTA (its confirm dialog's inputs); `null` renders no pass button. */
  passOn?: NudgePassContext | null;
  /** BAL-720 — the invite dialog asks each expert for a proposal straight away. */
  inviteToPropose?: boolean;
  primary?: NudgeButtonDescriptor;
  secondary?: NudgeButtonDescriptor;
}

/**
 * The A2-wired CTAs that live in {@link NudgeActions}, keyed by `${lens}:${status}`.
 * Each names which presentational button slot ('primary'/'secondary') is live and
 * the behavior. Any CTA NOT listed here renders NO button (its owning slice wires
 * it later). This keeps `nudgeFor` copy presentational while A2 only lights up the
 * triage/invite/book CTAs it owns.
 */
type WiredAction =
  | 'invite'
  | 'request-exploratory'
  | 'book-exploratory'
  | 'build-proposal'
  // The conversation stage's own share-availability handler, via `expert-call-bridge`.
  | 'propose-times'
  // Opens the expert's "Pass on this project?" confirm (`PassOnRequestDialog`).
  | 'pass';

const WIRED: Record<string, { primary?: WiredAction; secondary?: WiredAction }> = {
  'admin:requested': { primary: 'invite', secondary: 'request-exploratory' },
  'admin:exploratory_meeting_requested': { primary: 'invite' },
  'admin:experts_invited': { secondary: 'invite' },
  'client:exploratory_meeting_requested': { primary: 'book-exploratory' },
  // A6.2 activation gate: copy alone won't enable the CTA — this WIRED entry +
  // the `build-proposal` handler navigate the expert to the proposal composer.
  'expert:proposal_requested': { primary: 'build-proposal' },
};

const PRIMARY_CLASS =
  'bg-primary text-primary-foreground inline-flex min-h-11 items-center gap-2 rounded-[10px] px-4 text-[13.5px] font-semibold transition-opacity hover:opacity-90 focus-visible:ring-2 focus-visible:outline-none lg:min-h-9 focus-visible:ring-ring';
const SECONDARY_CLASS =
  'border-border bg-card text-muted-foreground hover:text-foreground inline-flex min-h-11 items-center gap-1.5 rounded-[10px] border px-3.5 text-[13px] font-medium transition-colors focus-visible:ring-2 focus-visible:outline-none lg:min-h-9 focus-visible:ring-ring';

/**
 * Interactive CTA island for the nudge bar. Renders the primary/secondary buttons
 * the presentational `NudgeBar` would otherwise draw inert, wiring the A2 CTAs
 * (invite, request-exploratory, book-exploratory) to Server Actions with toasts +
 * analytics. A CTA with no handler renders no button; the button row renders only when at least one does.
 */
export function NudgeActions({
  lens,
  status,
  requestId,
  viewerRelationshipId = null,
  passOn = null,
  inviteToPropose = false,
  primary,
  secondary,
}: Readonly<NudgeActionsProps>): React.JSX.Element {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [inviteOpen, setInviteOpen] = useState(false);
  const [passOpen, setPassOpen] = useState(false);
  const proposeTimes = useExpertProposeTimes();
  const proposeTimesPending = useExpertProposeTimesPending();
  const wired = WIRED[`${lens}:${status}`] ?? {};

  const runRequestExploratory = useCallback((): void => {
    startTransition(async () => {
      const result = await requestExploratoryMeetingAction({ requestId });
      if (!result.success) {
        toast.error(result.error);
        return;
      }
      track(PROJECT_EVENTS.PROJECT_REQUEST_STATUS_TRANSITIONED, {
        request_id: requestId,
        from: result.from,
        to: result.to,
        actor: 'admin',
        time_to_first_admin_action_ms: result.firstAdminActionMs,
      });
      toast.success('Exploratory call requested — the client has been notified.');
    });
  }, [requestId]);

  const runBookExploratory = useCallback((): void => {
    startTransition(async () => {
      const result = await bookExploratoryMeetingAction({ requestId });
      if (result.success) {
        toast.success(result.confirmation.message);
      } else {
        toast.error(result.error);
      }
    });
  }, [requestId]);

  // A6.2: navigate the expert to the proposal composer. Pure navigation (no
  // status transition), so — matching the local pattern where only state-
  // changing CTAs fire analytics — this fires no event here.
  const runBuildProposal = useCallback((): void => {
    if (viewerRelationshipId === null) return;
    router.push(`/projects/${requestId}/proposal/${viewerRelationshipId}`);
  }, [router, requestId, viewerRelationshipId]);

  const handlerFor = (action: WiredAction | undefined): (() => void) | undefined => {
    if (action === 'invite') return () => setInviteOpen(true);
    if (action === 'request-exploratory') return runRequestExploratory;
    if (action === 'book-exploratory') return runBookExploratory;
    if (action === 'build-proposal') {
      return viewerRelationshipId === null ? undefined : runBuildProposal;
    }
    if (action === 'propose-times') return proposeTimes ?? undefined;
    if (action === 'pass') return passOn === null ? undefined : () => setPassOpen(true);
    return undefined;
  };

  // A descriptor's own `action` wins over the status-keyed lookup — resolved ONCE so
  // the click handlers and the dialog mount below can never disagree.
  const primaryAction = primary?.action ?? wired.primary;
  const secondaryAction = secondary?.action ?? wired.secondary;
  const primaryHandler = handlerFor(primaryAction);
  const secondaryHandler = handlerFor(secondaryAction);
  const primarySharing = primaryAction === 'propose-times' && proposeTimesPending;
  const secondarySharing = secondaryAction === 'propose-times' && proposeTimesPending;
  // Token → component on THIS side of the boundary (the descriptor carries only a name).
  const PrimaryIcon = primary ? NUDGE_ICONS[primary.icon] : null;
  const SecondaryIcon = secondary ? NUDGE_ICONS[secondary.icon] : null;

  const showPrimary = primary !== undefined && PrimaryIcon !== null && primaryHandler !== undefined;
  const showSecondary =
    secondary !== undefined && SecondaryIcon !== null && secondaryHandler !== undefined;

  return (
    <>
      {(showPrimary || showSecondary) && (
        <div className="mt-3.5 ml-8 flex flex-wrap items-center gap-2.5">
          {showPrimary && (
            <button
              type="button"
              disabled={isPending || primarySharing}
              onClick={primaryHandler}
              className={cn(PRIMARY_CLASS, (isPending || primarySharing) && 'opacity-70')}
            >
              <PrimaryIcon className="h-3.5 w-3.5" aria-hidden="true" />
              {primarySharing ? 'Sharing…' : primary.label}
            </button>
          )}
          {showSecondary && (
            <button
              type="button"
              disabled={isPending || secondarySharing}
              onClick={secondaryHandler}
              className={cn(SECONDARY_CLASS, (isPending || secondarySharing) && 'opacity-70')}
            >
              <SecondaryIcon className="h-3.5 w-3.5" aria-hidden="true" />
              {secondarySharing ? 'Sharing…' : secondary.label}
            </button>
          )}
        </div>
      )}

      {(primaryAction === 'invite' || secondaryAction === 'invite') && (
        <ExpertInviteDialog
          open={inviteOpen}
          onOpenChange={setInviteOpen}
          requestId={requestId}
          alreadyInvitedIds={[]}
          mode={inviteToPropose ? 'propose' : 'invite'}
        />
      )}
      {passOn !== null && (primaryAction === 'pass' || secondaryAction === 'pass') && (
        <PassOnRequestDialog
          requestId={requestId}
          requestTitle={passOn.requestTitle}
          relationshipStatus={passOn.relationshipStatus}
          open={passOpen}
          onOpenChange={setPassOpen}
          surface="nudge"
        />
      )}
    </>
  );
}
