import { Lock, Shield, User, Users } from 'lucide-react';
import {
  directExpertOwesChoice,
  narrowToPassableRelationshipStatus,
  type PassableRelationshipStatus,
} from '@balo/shared/project-requests';
import { cn } from '@/lib/utils';
import type { KickoffUpfront, RequestDetailView } from '@/lib/project-request/request-detail-view';
import {
  BEFORE_INVITE_STATUSES,
  requestPhase,
  type RequestViewerContext,
} from '@/lib/project-request/resolve-request-lens';
import type {
  ConversationThreadView,
  ConversationView,
} from '@/lib/project-request/conversation-view-types';
import type { KickoffBillingCapture } from '@/lib/billing/billing-capture';
import { RequestCard } from './request-card';
import { RequestContext } from './request-context';
import { NudgeBar, nudgeFor, EXPERT_GATED_NUDGE } from './nudge-bar';
import { AdminHealthPanel } from './admin-health-panel';
import { AdminFeeOverridePanel } from './admin-fee-override-panel';
import { RequestDetailAnalytics } from './request-detail-analytics';
import { StatusStepper } from './status-stepper';
import { ClientStatusStepper } from './client-progress-steps';
import { EoiEntry } from './eoi-entry';
import { PassOnRequestControl } from './pass-on-request-control';
import { ExpertCallBridgeProvider } from './expert-call-bridge';
import { ProposalSlot } from './proposal-slot';
import { KickoffBoard } from './proposal/kickoff-board';
import { AdminKickoffBillingPanel } from './proposal/admin-kickoff-billing-panel';
import type { AdminKickoffBillingView } from '@/lib/project-request/admin-kickoff-billing-view';
import { BillingBlockedViewTracker } from './proposal/billing-blocked-view-tracker';
import { ConversationStage, type InitialStageAction } from './conversation/conversation-stage';
import { AcceptedWelcomeCard, type AcceptedWelcomeView } from './accepted-welcome-card';
import { MobileRequestSheet } from './conversation/mobile-request-sheet';
import { DeliveryWorkspaceLink } from '@/components/balo/engagement/delivery-workspace-link';
import { RequestFilesProvider } from '@/components/balo/project-request/files/request-files-provider';
import { DocumentList } from './document-list';
import type { RequestFilesView } from '@/lib/request-files/load-request-files';
import { CloseRequestControl } from './close/close-request-control';
import { ClosedBanner } from './close/closed-banner';
import { ClosedTrackList } from './close/closed-track-list';
import { BaloPanel } from './balo-panel';
import type { BaloPanelView } from '@/lib/project-request/load-balo-panel';
import type { BookableStepsView } from '@/lib/expert/bookable-steps';

interface RequestDetailShellProps {
  view: RequestDetailView;
  ctx: RequestViewerContext;
  /** The signed-in viewer's id; scopes the expert's stored EOI draft. */
  viewerUserId: string;
  /**
   * BAL-706 — the expert lens's live "Before you send" steps for the EOI card, loaded by the page
   * (only for an expert with a live relationship and no EOI yet). `null` leaves the card as it was.
   */
  bookableSteps?: BookableStepsView | null;
  /**
   * Phase-2 participant payload (loaded by the page). Optional/null-safe —
   * a missing payload renders the zero-thread invitation stage, never a crash.
   */
  conversation?: ConversationView | null;
  /**
   * BAL-324 admin billing + payment-terms projection (observer lens only, loaded
   * by the page). Null for participants and when no kickoff board is active.
   */
  adminBilling?: AdminKickoffBillingView | null;
  /**
   * Client billing-capture context (BAL-323), loaded by the page. Non-null ONLY for
   * the client lens on an accepted request; forwarded to the KickoffBoard.
   */
  billingCapture?: KickoffBillingCapture | null;
  /**
   * The kickoff checklist's upfront amount, loaded by the page; forwarded to the
   * KickoffBoard. Null when nothing is due upfront (or no kickoff board is active).
   */
  kickoffUpfront?: KickoffUpfront | null;
  /**
   * The start of the next upcoming call with the accepted expert, resolved by the page for every
   * lens (the admin has no conversation thread). Forwarded to the KickoffBoard's optional
   * kickoff-call row; `null` when none is booked or no kickoff board is active.
   */
  kickoffNextCallStartIso?: string | null;
  /**
   * BAL-331 deep-link: the delivery engagement's id, resolved by the page ONLY
   * when the request is `kickoff_approved`. When set, every lens sees the "View
   * delivery workspace" entry in the kickoff region. Null before an engagement
   * exists.
   */
  deliveryEngagementId?: string | null;
  /**
   * BAL-616 — true when the delivery engagement is `active`. Forwarded to `ConversationStage`,
   * where a completed or cancelled project stops offering the in-place call dialog.
   */
  deliveryActive?: boolean;
  /**
   * BAL-283 (D12) — the VIEWER's OWN email domain (never a counterparty's — ADR-1044 is not
   * engaged), resolved by the page from the session user's email. Threaded to
   * `ConversationStage` for the intro-call dialog's guest composer disclosure.
   */
  viewerEmailDomain?: string | null;
  /**
   * BAL-431 / ADR-1048 — the request-file audience panel's server-resolved view, loaded by the
   * page via `loadRequestFiles` (which runs its own `authorizeRequestFileScope` gate). `null`
   * ⇒ the viewer has no file lens, or the request has no relationships yet — the section is
   * simply absent, never an error.
   */
  requestFilesView?: RequestFilesView | null;
  /**
   * BAL-540 — true when the CLIENT lens viewer holds `CAPABILITIES.MANAGE_REQUESTS` on the
   * request's company (resolved server-side by `page.tsx` — a boolean, never a role/lens, so
   * this Server Component never re-derives authorization from a view input, ADR-1029).
   */
  canClose?: boolean;
  /** BAL-540 — true when the ADMIN lens viewer holds `PLATFORM_CAPABILITIES.CLOSE_ANY_REQUEST`. */
  canCloseAsAdmin?: boolean;
  /**
   * BAL-540 — the CLIENT lens's per-track "no" control on the conversation thread. The SAME
   * capability as {@link canClose} (`MANAGE_REQUESTS`), resolved once by `page.tsx` and
   * forwarded verbatim to `ConversationStage`. Kept as its OWN prop rather than reusing
   * `canClose` so the two affordances can diverge without a silent behaviour change, and so
   * the thread through page → shell → stage is legible at every hop (it was missing entirely
   * on the first pass, which made the control unreachable). Defaults `false`.
   */
  canDecline?: boolean;
  /**
   * BAL-541 — the "Balo" staff panel's server-resolved view, loaded by the page ONLY when
   * `ctx.canSeeBaloPanel` holds. `null` ⇒ the panel does not exist for this viewer — the shell
   * keys its layout off this NULL-NESS (never off lens/archetype/status, D5): the panel renders
   * on a CLOSED request too, so closing must not hide it.
   */
  baloPanel?: BaloPanelView | null;
  /**
   * BAL-720 — nobody at the client company has joined (ADR-1063). Resolved by `page.tsx` for the
   * observer archetype only (`false` for everyone else), so the shell never re-derives it: the
   * admin's invite asks each expert for a proposal straight away.
   */
  awaitingClientClaim?: boolean;
  /** A deep-link action for the conversation stage to run once on arrival. */
  initialAction?: InitialStageAction;
  /**
   * The page arrived from a calendar sign-in started on the EOI card's steps, so on mobile the
   * request sheet holding that card opens to show the result. Defaults `false`.
   */
  calendarReturn?: boolean;
  /**
   * The welcome card for a client who just accepted from the emailed link. The page resolves it
   * (client lens, accepted proposal, `?welcome=accepted`); `null` renders nothing.
   */
  acceptedWelcome?: AcceptedWelcomeView | null;
}

/** Defensive fallback when the page passed no conversation payload. */
const EMPTY_CONVERSATION_VIEW: ConversationView = {
  viewerUserId: '',
  threads: [],
  defaultThreadId: null,
  initialMessages: [],
  initialHasEarlier: false,
  initialFiles: [],
  realtimeEnabled: false,
};

const LENS_META = {
  client: {
    label: 'Client',
    icon: User,
    tone: 'text-primary',
    ring: 'border-primary/25 bg-primary/5',
  },
  expert: {
    label: 'Expert',
    icon: Shield,
    // Distinct brand-violet (reuses the gradient palette) so the three lenses
    // read apart: client=primary blue, expert=violet, admin=info cyan.
    tone: 'text-violet-600 dark:text-violet-400',
    ring: 'border-violet-500/25 bg-violet-500/5',
  },
  admin: { label: 'Admin', icon: Users, tone: 'text-info', ring: 'border-info/25 bg-info/5' },
} as const;

const STATUS_LABEL_BEFORE_INVITE = new Set<string>(BEFORE_INVITE_STATUSES);

/** BAL-604 — the viewer-expert's own track stage when they can pass on it, else null. */
function expertPassableStatus(
  view: RequestDetailView,
  ctx: RequestViewerContext
): PassableRelationshipStatus | null {
  if (ctx.lens !== 'expert' || !ctx.isInvitedExpert) return null;
  return narrowToPassableRelationshipStatus(view.viewerRelationshipStatus ?? '');
}

/**
 * The direct-request take-it-on-or-pass fact for the page nudge. Read off the viewer's OWN
 * thread; without one there is no evidence either way, so the normal cell is served.
 */
function owesDirectChoice(
  view: RequestDetailView,
  viewerThread: ConversationThreadView | null
): boolean {
  if (viewerThread === null) return false;
  return directExpertOwesChoice({
    onDirectLeg: view.onDirectLeg,
    relationshipStatus: view.viewerRelationshipStatus ?? '',
    availabilityShared: viewerThread.availabilitySharedAtIso !== null,
    sentMessage: viewerThread.viewerHasSentMessage,
  });
}

type ShellNudge = ReturnType<typeof nudgeFor>;

/**
 * The page nudge. Expert lens: the proposal-phase cells key on the VIEWER'S relationship
 * status (BAL-272 divergence fix) — request status is the max-progress aggregate — and on
 * the open change request on their own thread (the revise cell).
 */
function shellNudge(
  view: RequestDetailView,
  ctx: RequestViewerContext,
  isExpertGated: boolean,
  viewerThread: ConversationThreadView | null,
  awaitingClientClaim: boolean
): ShellNudge {
  if (isExpertGated) return EXPERT_GATED_NUDGE;
  const directLeg = view.onDirectLeg
    ? { companyName: view.companyName, owesChoice: owesDirectChoice(view, viewerThread) }
    : null;
  return nudgeFor(
    ctx.lens,
    view.status,
    view.viewerRelationshipStatus,
    viewerThread?.changeRequest ?? null,
    directLeg,
    awaitingClientClaim
  );
}

/** Whether the nudge itself carries a "Pass on this project" CTA. */
function nudgeOffersPass(nudge: ShellNudge): boolean {
  return nudge?.primary?.action === 'pass' || nudge?.secondary?.action === 'pass';
}

/**
 * BAL-540 — whether the header's "Close request" control shows. Never once already closed,
 * and never for the expert lens (an expert on a closed request never reaches this shell at
 * all — `page.tsx`'s ended-track branch intercepts them first).
 */
function showsCloseControl(
  ctx: RequestViewerContext,
  isClosed: boolean,
  canClose: boolean,
  canCloseAsAdmin: boolean
): boolean {
  if (isClosed) return false;
  return (ctx.lens === 'client' && canClose) || (ctx.lens === 'admin' && canCloseAsAdmin);
}

/** A client-lens member (not owner/admin) blocked from the outstanding billing step. */
function isBillingBlocked(
  ctx: RequestViewerContext,
  view: RequestDetailView,
  billingCapture: KickoffBillingCapture | null
): billingCapture is KickoffBillingCapture {
  return (
    ctx.lens === 'client' &&
    view.kickoff !== null &&
    !view.kickoff.clientBillingConfirmed &&
    billingCapture !== null &&
    !billingCapture.canManage
  );
}

/**
 * The client sees five plain steps (four on the direct leg); experts and staff keep the
 * eight-step pipeline. A display choice only: nothing here authorises anything.
 */
function PipelineStepper({
  view,
  ctx,
}: Readonly<{ view: RequestDetailView; ctx: RequestViewerContext }>): React.JSX.Element {
  if (ctx.lens === 'client') {
    return (
      <ClientStatusStepper
        status={view.status}
        directExpertFirstName={view.directExpertFirstName}
        hasLiveExpert={view.hasLiveExpert}
      />
    );
  }
  return <StatusStepper current={view.status} />;
}

/** "Viewing as {lens}" line + phase pill (participants only) + the BAL-540 close control. */
function LensLine({
  ctx,
  isPhase2,
  isClosed,
  closeControl,
}: Readonly<{
  ctx: RequestViewerContext;
  isPhase2: boolean;
  isClosed: boolean;
  closeControl: React.ReactNode;
}>): React.JSX.Element {
  const meta = LENS_META[ctx.lens];
  const Icon = meta.icon;
  return (
    <div className="mb-4 flex flex-wrap items-center gap-3">
      <span
        className={cn(
          'inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs',
          meta.ring
        )}
      >
        <Icon className={cn('h-3 w-3', meta.tone)} aria-hidden="true" />
        <span className="text-muted-foreground">Viewing as</span>
        <strong className={cn('font-semibold', meta.tone)}>{meta.label}</strong>
      </span>
      {!isClosed && ctx.archetype === 'participant' && (
        <span className="text-muted-foreground inline-flex items-center gap-1.5 text-xs">
          <span
            className={cn('h-1.5 w-1.5 rounded-full', isPhase2 ? 'bg-violet-500' : 'bg-primary')}
            aria-hidden="true"
          />
          {isPhase2 ? 'Phase 2 — conversation' : 'Phase 1 — request'}
        </span>
      )}
      <div className="ml-auto">{closeControl}</div>
    </div>
  );
}

/** Expert lock card — request not yet open to the (uninvited) expert. */
function ExpertGatedCard(): React.JSX.Element {
  return (
    <RequestCard className="px-10 py-12 text-center">
      <span className="bg-muted mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-2xl">
        <Lock className="text-muted-foreground h-6 w-6" aria-hidden="true" />
      </span>
      <h3 className="text-foreground text-lg font-semibold">
        This request isn&apos;t open to experts yet
      </h3>
      <p className="text-muted-foreground mx-auto mt-2 max-w-sm text-sm leading-relaxed">
        Balo is still scoping it with the client. If invited, you&apos;ll get an email with a direct
        link to express interest.
      </p>
    </RequestCard>
  );
}

/**
 * The layout switch. Branches on archetype / expert-gating / phase into the four
 * layouts from the Lens × Status matrix:
 *  - observer (admin): full RequestContext + AdminHealthPanel (once invited)
 *  - expert-gated: lock card + waiting nudge
 *  - participant Phase 2: live ConversationStage (main island) + compact panel
 *    (desktop right column; mobile slim request bar → bottom sheet)
 *  - participant Phase 1: full-width RequestContext hero
 *
 * Everything is server-rendered except the analytics island and the Phase-2
 * conversation island (+ its mobile request-sheet wrapper, whose CHILDREN stay
 * server-rendered via RSC composition).
 */
export function RequestDetailShell({
  view,
  ctx,
  viewerUserId,
  bookableSteps = null,
  conversation = null,
  adminBilling = null,
  billingCapture = null,
  kickoffUpfront = null,
  kickoffNextCallStartIso = null,
  deliveryEngagementId = null,
  deliveryActive = true,
  viewerEmailDomain = null,
  requestFilesView = null,
  canClose = false,
  canCloseAsAdmin = false,
  canDecline = false,
  baloPanel = null,
  awaitingClientClaim = false,
  initialAction,
  calendarReturn = false,
  acceptedWelcome = null,
}: Readonly<RequestDetailShellProps>): React.JSX.Element {
  const phase = requestPhase(view.status);
  const isPhase2 = phase === 'phase2';
  const isClosed = phase === 'closed';
  const isExpertGated = ctx.lens === 'expert' && STATUS_LABEL_BEFORE_INVITE.has(view.status);
  // BAL-541 (D5) — built once; the layout switches on THIS NODE'S null-ness, never on
  // lens/archetype/status. `null` when the page never loaded a panel (the viewer holds
  // neither BAL-541 token) — the shell never re-derives that from `ctx`.
  // key={view.id}: App Router preserves client state across dynamic-param navigation
  // (/projects/A → /projects/B) — keying by request remounts the panel so A's owner/notes/
  // draft state never lingers under B's URL (mirrors ConversationStage/EoiEntry below).
  const baloPanelNode =
    baloPanel === null ? null : <BaloPanel key={view.id} requestId={view.id} view={baloPanel} />;
  const closeControl = showsCloseControl(ctx, isClosed, canClose, canCloseAsAdmin) ? (
    <CloseRequestControl
      requestId={view.id}
      requestTitle={view.title}
      companyName={view.companyName}
      variant={ctx.lens === 'admin' ? 'admin' : 'client'}
      liveTracks={view.liveTracksForClose}
    />
  ) : null;
  // BAL-616 — a closed request's conversation, only when it has a thread to show.
  const closedConversation =
    isClosed && conversation !== null && conversation.threads.length > 0 ? conversation : null;
  const viewerThread =
    conversation?.threads.find((t) => t.relationshipId === ctx.relationshipId) ?? null;
  const nudge = shellNudge(view, ctx, isExpertGated, viewerThread, awaitingClientClaim);
  // BAL-604 — the pass confirm's inputs, shared by the quiet control and a nudge `pass` CTA.
  const passableStatus = expertPassableStatus(view, ctx);
  // The nudge's own "Pass on this project" is the single Pass entry point while it is showing, so
  // the quiet control is not mounted beside it.
  const nudgeCarriesPass = !isExpertGated && !isClosed && nudgeOffersPass(nudge);
  // Health panel only once there are relationships (none before experts_invited).
  const showHealthPanel = ctx.archetype === 'observer' && view.relationships.length > 0;

  // Fire the blocked-view event ONCE from here (the shell mounts once; the KickoffBoard
  // mounts twice per client — desktop + mobile sheet).
  const billingBlocked = isBillingBlocked(ctx, view, billingCapture);

  // Phase-2 expert compact EOI card. Rendered at BOTH the mobile sheet and the desktop
  // right column, so it's built once here — sharing one element avoids duplicating the
  // JSX at both call sites. key={view.id}: App Router preserves client state across
  // dynamic-param navigation (/projects/A → /projects/B); keying by request remounts the
  // card so A's in-progress EOI draft never bleeds into B (mirrors ConversationStage).
  // Mounted twice (mobile sheet + desktop column, one CSS-hidden), so each instance names its
  // placement and only the one matching the viewport runs the "Before you send" steps.
  const expertCompactEoi = (placement: 'mobile' | 'desktop'): React.JSX.Element | null =>
    view.viewerEoi ? (
      <EoiEntry
        key={view.id}
        requestId={view.id}
        viewerUserId={viewerUserId}
        relationshipId={ctx.relationshipId}
        initialHasEoi={view.viewerEoi.hasLiveEoi}
        initialMessageHtml={view.viewerEoi.messageHtml}
        isInvitedExpert={ctx.isInvitedExpert}
        companyName={view.companyName}
        bookableSteps={bookableSteps}
        stepsPlacement={placement}
        compact
      />
    ) : null;

  // Mounted below the expert's main action; keyed by request (with a prefix, since it is a sibling
  // of the EOI card keyed by the bare id) so a confirm dialog never lingers across
  // /projects/A → /projects/B. The gated and closed branches never mount it.
  const expertPassControl =
    passableStatus === null || nudgeCarriesPass ? null : (
      <PassOnRequestControl
        key={`pass-${view.id}`}
        requestId={view.id}
        requestTitle={view.title}
        relationshipStatus={passableStatus}
      />
    );

  return (
    <ExpertCallBridgeProvider>
      {/* BAL-431 / ADR-1048 — the request's shared files, for EVERY lens/phase: the Files card,
          the All files sheet and the conversation's file cards all read from this one provider.
          `requestFilesView` is `null` when the loader found no lens, or the viewer is an expert
          whose track has not opened (no EOI yet) — the provider then adds nothing and each
          surface falls back to the brief alone. */}
      <RequestFilesProvider
        requestId={view.id}
        initialView={requestFilesView}
        brief={<DocumentList requestId={view.id} documents={view.documents} />}
      >
        <div>
          <RequestDetailAnalytics
            requestId={view.id}
            lens={ctx.lens}
            archetype={ctx.archetype}
            status={view.status}
            phase={phase}
          />

          {billingBlocked && (
            <BillingBlockedViewTracker companyId={billingCapture.companyId} requestId={view.id} />
          )}

          <LensLine ctx={ctx} isPhase2={isPhase2} isClosed={isClosed} closeControl={closeControl} />

          {/* BAL-540 — the stepper and the nudge bar are replaced by `ClosedBanner` once a request
          is closed (design ref: no stage pill, no nudge on a terminal request). */}
          {!isClosed && (
            <>
              {/* At-a-glance pipeline position — shown for every lens. A slim full-width
              strip; the experts' and staff's eight-step stepper scrolls horizontally on narrow
              viewports, the client's plain steps wrap their labels instead. */}
              <div
                className="animate-in fade-in slide-in-from-bottom-2 fill-mode-both mb-5 duration-500 motion-reduce:animate-none"
                style={{ animationDelay: '60ms' }}
              >
                <PipelineStepper view={view} ctx={ctx} />
              </div>

              {/* BAL-331 deep-link: once kickoff is approved and a delivery engagement
              exists, surface the workspace entry for EVERY lens. Rendered once here
              (a single navigational Link) so it never duplicates across the mobile /
              desktop kickoff-board mounts. */}
              {deliveryEngagementId && (
                <div
                  className="border-border bg-card animate-in fade-in slide-in-from-bottom-2 fill-mode-both mb-5 flex flex-wrap items-center justify-between gap-2 rounded-2xl border px-4 py-3 duration-500 motion-reduce:animate-none"
                  style={{ animationDelay: '90ms' }}
                >
                  <span className="text-muted-foreground text-sm">
                    Kickoff approved — delivery is underway.
                  </span>
                  <DeliveryWorkspaceLink engagementId={deliveryEngagementId} />
                </div>
              )}

              {nudge && (
                <div
                  className="animate-in fade-in slide-in-from-bottom-2 fill-mode-both mb-5 duration-500 motion-reduce:animate-none"
                  style={{ animationDelay: '120ms' }}
                >
                  <NudgeBar
                    key={view.id}
                    nudge={nudge}
                    lens={ctx.lens}
                    status={view.status}
                    requestId={view.id}
                    viewerRelationshipId={ctx.relationshipId}
                    passOn={
                      passableStatus === null
                        ? null
                        : { requestTitle: view.title, relationshipStatus: passableStatus }
                    }
                    inviteToPropose={awaitingClientClaim}
                  />
                </div>
              )}
            </>
          )}

          {/* BAL-540 — the closed state (design ref `ClosedBanner` + frozen `TrackCard`s). Only the
          client + admin lenses ever reach this: a closed-out expert is intercepted earlier by
          `page.tsx`'s ended-track branch (`resolveRequestLens` returns `null` for a declined
          relationship, and every track is declined by the close cascade).
          BAL-616 — the layout switches on DATA, never lens: when the client's view carries at
          least one surviving thread, the conversation shows read-only beside the track list;
          otherwise (admin, or closed before any EOI) the layouts below are unchanged and the
          stage's "Once experts express interest…" empty state is never mounted. */}
          {isClosed && (
            <div className="animate-in fade-in slide-in-from-bottom-2 fill-mode-both space-y-5 duration-500 motion-reduce:animate-none">
              {view.closed && (
                <ClosedBanner
                  closed={view.closed}
                  viewerLens={ctx.lens === 'admin' ? 'admin' : 'client'}
                />
              )}
              {closedConversation !== null && (
                <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-[minmax(0,1.7fr)_minmax(0,1fr)]">
                  <div className="min-w-0">
                    <ConversationStage
                      key={view.id}
                      requestId={view.id}
                      lens={ctx.lens === 'expert' ? 'expert' : 'client'}
                      requestStatus={view.status}
                      view={closedConversation}
                      requestTitle={view.title}
                      clientCompanyName={view.companyName}
                      viewerEmailDomain={viewerEmailDomain}
                      canDecline={canDecline}
                      deliveryEngagementId={deliveryEngagementId}
                    />
                  </div>
                  <div className="space-y-5">
                    {baloPanelNode}
                    <ClosedTrackList tracks={view.closedTracks} />
                    <RequestContext view={view} variant="compact" />
                  </div>
                </div>
              )}
              {/* BAL-541 (D5) — the design reference renders the Balo panel unconditionally inside
              the admin grid (`request-close.jsx:1604,1633-1644`), and the handover note matters
              MOST once a request has ended. Switches on `baloPanelNode`'s null-ness, never on
              `ctx.archetype` — an admin who cannot see the panel (no BAL-541 token, however
              unlikely today) still gets the plain single-column closed layout. */}
              {closedConversation === null && baloPanelNode === null && (
                <>
                  <RequestContext view={view} variant="full" />
                  <ClosedTrackList tracks={view.closedTracks} />
                </>
              )}
              {closedConversation === null && baloPanelNode !== null && (
                <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
                  <div className="space-y-5">
                    <RequestContext view={view} variant="full" />
                    <ClosedTrackList tracks={view.closedTracks} />
                  </div>
                  <div className="space-y-5">{baloPanelNode}</div>
                </div>
              )}
            </div>
          )}

          <div
            className="animate-in fade-in slide-in-from-bottom-2 fill-mode-both duration-500 motion-reduce:animate-none"
            style={{ animationDelay: '180ms' }}
          >
            {!isClosed && ctx.archetype === 'observer' && (
              <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
                <RequestContext view={view} variant="full" />
                <div className="space-y-5">
                  {/* BAL-541 — "who is handling this, and what the last person left behind" is
                  the orienting fact for an admin landing on a request; it sits ABOVE the fee
                  control, which is a rarer act. */}
                  {baloPanelNode}
                  {/* BAL-358: request-level Balo fee control — config-first, so it shows
                  even before any expert is invited (the mapper populates baloFeeBps
                  for the observer lens only; the guard is defensive). */}
                  {view.baloFeeBps !== null && (
                    <AdminFeeOverridePanel requestId={view.id} baloFeeBps={view.baloFeeBps} />
                  )}
                  {/* Kickoff board is the admin's first CTA — above the health panel. */}
                  {view.kickoff && (
                    <KickoffBoard
                      requestId={view.id}
                      acceptedRelationshipId={view.kickoff.acceptedRelationshipId}
                      lens={ctx.lens}
                      clientBillingConfirmed={view.kickoff.clientBillingConfirmed}
                      upfrontInvoiceRaised={view.kickoff.upfrontInvoiceRaised}
                      approved={view.kickoff.approved}
                      expertName={view.kickoff.expertName}
                      clientCompanyName={view.companyName}
                      upfront={kickoffUpfront}
                      nextCallStartIso={kickoffNextCallStartIso}
                      billing={billingCapture}
                    />
                  )}
                  {/* BAL-324: billing + payment-terms visibility (observer only). Sits
                  under the kickoff board so the admin sees WHY the billing gate is
                  open and can remind the client inline. */}
                  {view.kickoff && (
                    <AdminKickoffBillingPanel
                      view={adminBilling ?? null}
                      requestId={view.id}
                      acceptedRelationshipId={view.kickoff.acceptedRelationshipId}
                      clientBillingConfirmed={view.kickoff.clientBillingConfirmed}
                      approved={view.kickoff.approved}
                    />
                  )}
                  {showHealthPanel && (
                    <AdminHealthPanel
                      requestId={view.id}
                      status={view.status}
                      companyName={view.companyName}
                      relationships={view.relationships}
                      awaitingClientClaim={awaitingClientClaim}
                    />
                  )}
                </div>
              </div>
            )}

            {ctx.archetype === 'participant' && isExpertGated && <ExpertGatedCard />}

            {!isClosed && ctx.archetype === 'participant' && !isExpertGated && !isPhase2 && (
              <div className="space-y-5">
                <RequestContext view={view} variant="full" />
                {/* Expert Phase-1: the EOI-entry card sits under the brief. The client
                lens never sees it (no `viewerEoi`).
                key={view.id}: App Router preserves client state across dynamic-param
                navigation (/projects/A → /projects/B) — keying by request remounts the
                card so A's in-progress EOI draft never lingers under B's URL. Mirrors
                the ConversationStage keying below. */}
                {ctx.lens === 'expert' && view.viewerEoi && (
                  <EoiEntry
                    key={view.id}
                    requestId={view.id}
                    viewerUserId={viewerUserId}
                    relationshipId={ctx.relationshipId}
                    initialHasEoi={view.viewerEoi.hasLiveEoi}
                    initialMessageHtml={view.viewerEoi.messageHtml}
                    isInvitedExpert={ctx.isInvitedExpert}
                    companyName={view.companyName}
                    bookableSteps={bookableSteps}
                  />
                )}
                {expertPassControl}
              </div>
            )}

            {ctx.archetype === 'participant' && !isExpertGated && isPhase2 && (
              <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-[minmax(0,1.7fr)_minmax(0,1fr)]">
                <div className="min-w-0 space-y-4">
                  {acceptedWelcome !== null && <AcceptedWelcomeCard view={acceptedWelcome} />}
                  {/* Mobile: slim request bar → bottom sheet. Children are the SAME
                  server-rendered compact panel the desktop right column shows
                  (RSC composition through the client sheet wrapper). */}
                  <div className="lg:hidden">
                    <MobileRequestSheet
                      title={view.title}
                      openOnArrival={calendarReturn && ctx.lens === 'expert'}
                    >
                      <div className="space-y-5">
                        {ctx.lens === 'expert' && (
                          <>
                            <div className="flex justify-end">
                              <ProposalSlot
                                requestId={view.id}
                                viewerRelationshipStatus={view.viewerRelationshipStatus}
                                viewerRelationshipId={ctx.relationshipId}
                              />
                            </div>
                            {expertCompactEoi('mobile')}
                            {expertPassControl}
                          </>
                        )}
                        {/* Kickoff board for BOTH client + winning expert (null otherwise). */}
                        {view.kickoff && (
                          <KickoffBoard
                            requestId={view.id}
                            acceptedRelationshipId={view.kickoff.acceptedRelationshipId}
                            lens={ctx.lens}
                            clientBillingConfirmed={view.kickoff.clientBillingConfirmed}
                            upfrontInvoiceRaised={view.kickoff.upfrontInvoiceRaised}
                            approved={view.kickoff.approved}
                            expertName={view.kickoff.expertName}
                            clientCompanyName={view.companyName}
                            upfront={kickoffUpfront}
                            nextCallStartIso={kickoffNextCallStartIso}
                            billing={billingCapture}
                            mobile
                          />
                        )}
                        <RequestContext view={view} variant="compact" />
                      </div>
                    </MobileRequestSheet>
                  </div>
                  {/* key={view.id}: App Router preserves client state across
                  dynamic-param navigation (/projects/A → /projects/B) — keying
                  by request remounts the island so A's threads never linger
                  under B's URL. */}
                  <ConversationStage
                    key={view.id}
                    requestId={view.id}
                    lens={ctx.lens === 'expert' ? 'expert' : 'client'}
                    requestStatus={view.status}
                    view={conversation ?? EMPTY_CONVERSATION_VIEW}
                    requestTitle={view.title}
                    clientCompanyName={view.companyName}
                    viewerEmailDomain={viewerEmailDomain}
                    canDecline={canDecline}
                    deliveryEngagementId={deliveryEngagementId}
                    deliveryActive={deliveryActive}
                    initialAction={initialAction}
                  />
                </div>
                <div className="hidden space-y-5 lg:block">
                  {/* Expert Phase-2: the gated "Build proposal" header slot + a compact
                  EOI card so withdraw/resubmit stays reachable once the request has
                  flipped to the conversation. The client lens gets neither. */}
                  {ctx.lens === 'expert' && (
                    <>
                      <div className="flex justify-end">
                        <ProposalSlot
                          requestId={view.id}
                          viewerRelationshipStatus={view.viewerRelationshipStatus}
                          viewerRelationshipId={ctx.relationshipId}
                        />
                      </div>
                      {expertCompactEoi('desktop')}
                      {expertPassControl}
                    </>
                  )}
                  {/* Kickoff board for BOTH client + winning expert (null otherwise). */}
                  {view.kickoff && (
                    <KickoffBoard
                      requestId={view.id}
                      acceptedRelationshipId={view.kickoff.acceptedRelationshipId}
                      lens={ctx.lens}
                      clientBillingConfirmed={view.kickoff.clientBillingConfirmed}
                      upfrontInvoiceRaised={view.kickoff.upfrontInvoiceRaised}
                      approved={view.kickoff.approved}
                      expertName={view.kickoff.expertName}
                      clientCompanyName={view.companyName}
                      upfront={kickoffUpfront}
                      nextCallStartIso={kickoffNextCallStartIso}
                      billing={billingCapture}
                    />
                  )}
                  <RequestContext view={view} variant="compact" />
                </div>
              </div>
            )}
          </div>
        </div>
      </RequestFilesProvider>
    </ExpertCallBridgeProvider>
  );
}
