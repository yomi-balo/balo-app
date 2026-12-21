import { cn } from '@/lib/utils';
import { NUDGE_ICONS, type NudgeIconName } from './nudge-icons';
import type { RequestLens, ProjectRequestStatus } from '@/lib/project-request/resolve-request-lens';
import {
  reviseProposalCopy,
  type RelationshipStatus,
  type ThreadChangeRequestView,
} from '@/lib/project-request/conversation-view-types';
import { directChoiceHeadline } from '@/lib/project-request/direct-request-choice';
import { RequestCard } from './request-card';
import { NudgeActions, type NudgeButtonDescriptor, type NudgePassContext } from './nudge-actions';

type NudgeVariant = 'action' | 'waiting' | 'done' | 'commit';

export interface NudgeContent {
  variant: NudgeVariant;
  /** ⚠ A TOKEN, never a component. See `./nudge-icons`. */
  icon: NudgeIconName;
  headline: string;
  sub?: string;
  primary?: NudgeButtonDescriptor;
  secondary?: NudgeButtonDescriptor;
}

interface NudgeBarProps {
  nudge: NudgeContent;
  /** Viewer lens + request context — required to wire the interactive CTAs. */
  lens: RequestLens;
  status: ProjectRequestStatus;
  requestId: string;
  /**
   * The viewer-expert's own relationship id (`ctx.relationshipId`) — threaded to
   * `NudgeActions` so the `build-proposal` CTA can deep-link to the composer.
   * `null` for client/admin lenses.
   */
  viewerRelationshipId?: string | null;
  /** Enables a `pass` CTA — see `NudgeActions`. `null` for anyone without a passable track. */
  passOn?: NudgePassContext | null;
  /**
   * BAL-720 — the admin's invite asks each expert for a proposal straight away (nobody at the
   * client company has joined). Forwarded to `NudgeActions`' invite dialog.
   */
  inviteToPropose?: boolean;
}

const EYEBROW: Record<NudgeVariant, string> = {
  action: 'Your next step',
  commit: 'Your next step',
  waiting: 'Waiting',
  done: 'Done',
};

/** Accent token set per variant — semantic colors only (no hardcoded hex). */
function accentClasses(variant: NudgeVariant): {
  rail: string;
  iconWrap: string;
  icon: string;
  eyebrow: string;
} {
  if (variant === 'waiting') {
    return {
      rail: 'bg-warning',
      iconWrap: 'bg-warning/10 border-warning/30',
      icon: 'text-warning',
      eyebrow: 'text-warning',
    };
  }
  if (variant === 'done') {
    return {
      rail: 'bg-success',
      iconWrap: 'bg-success/10 border-success/30',
      icon: 'text-success',
      eyebrow: 'text-success',
    };
  }
  return {
    rail: 'bg-primary',
    iconWrap: 'bg-primary/10 border-primary/30',
    icon: 'text-primary',
    eyebrow: 'text-primary',
  };
}

/**
 * Presentational "always nudge" bar — one privileged next step per cell. Copy
 * comes from {@link nudgeFor}; the interactive CTA row is delegated to the
 * {@link NudgeActions} client island, which wires the A2 (BAL-269) triage/invite/
 * book CTAs to Server Actions and renders no button for the CTAs owned by later slices.
 * `NudgeBar` itself stays a server component.
 */
export function NudgeBar({
  nudge,
  lens,
  status,
  requestId,
  viewerRelationshipId = null,
  passOn = null,
  inviteToPropose = false,
}: Readonly<NudgeBarProps>): React.JSX.Element {
  const { variant, icon: iconName, headline, sub, primary, secondary } = nudge;
  const Icon = NUDGE_ICONS[iconName];
  const a = accentClasses(variant);
  const glow = variant === 'action' || variant === 'commit';

  return (
    <RequestCard glow={glow} className="overflow-hidden p-0">
      <div className="flex items-stretch">
        <span className={cn('w-1 shrink-0', a.rail)} aria-hidden="true" />
        <div className="flex-1 p-5">
          <div className="mb-1 flex items-center gap-2">
            <span
              className={cn(
                'flex h-6 w-6 shrink-0 items-center justify-center rounded-md border',
                a.iconWrap
              )}
            >
              <Icon className={cn('h-3.5 w-3.5', a.icon)} aria-hidden="true" />
            </span>
            <span className={cn('text-[10.5px] font-bold tracking-wider uppercase', a.eyebrow)}>
              {EYEBROW[variant]}
            </span>
          </div>
          <p className="text-foreground ml-8 text-[15px] font-semibold">{headline}</p>
          {sub && (
            <p className="text-muted-foreground mt-0.5 ml-8 text-sm leading-relaxed">{sub}</p>
          )}
          {(primary || secondary) && (
            <NudgeActions
              lens={lens}
              status={status}
              requestId={requestId}
              viewerRelationshipId={viewerRelationshipId}
              passOn={passOn}
              inviteToPropose={inviteToPropose}
              primary={primary}
              secondary={secondary}
            />
          )}
        </div>
      </div>
    </RequestCard>
  );
}

// ── nudgeFor — data-driven copy per (lens, status) ───────────────────
// Returns the single privileged next step for a cell, or null (no nudge).
// CTAs here are copy only — the NudgeBar renders no button for a CTA nobody has wired (siblings wire).

type NudgeMap = Partial<Record<ProjectRequestStatus, NudgeContent>>;

const CLIENT_NUDGES: NudgeMap = {
  requested: {
    variant: 'waiting',
    icon: 'clock',
    headline: "We're reviewing your request",
    sub: 'Balo is checking your brief and lining up the right experts — usually within one business day.',
    secondary: { label: 'Add more detail', icon: 'plus' },
  },
  exploratory_meeting_requested: {
    variant: 'action',
    icon: 'calendar',
    headline: 'Book your exploratory call with Balo',
    sub: 'A 20-minute call helps us match you precisely. Pick a time that suits you.',
    primary: { label: 'Book exploratory call', icon: 'calendar' },
  },
  experts_invited: {
    variant: 'waiting',
    icon: 'clock',
    headline: 'Experts are reviewing your request',
    // No notification promise: `project.eoi_submitted` reaches only the request's creator.
    sub: "We've invited specialists. Their expressions of interest will appear here as they come in.",
    secondary: { label: 'Message Balo', icon: 'messageSquare' },
  },
  // accepted / kickoff_approved: the KickoffBoard (BAL-291) owns ALL kickoff
  // messaging + actions for the client, so no global nudge here would conflict.
};

const EXPERT_NUDGES: NudgeMap = {
  experts_invited: {
    variant: 'action',
    icon: 'send',
    headline: "You're invited — submit your expression of interest",
    sub: "Balo thinks you're a strong fit. A short, specific EOI starts the conversation.",
    primary: { label: 'Write your EOI', icon: 'send' },
    secondary: { label: 'Re-read the brief', icon: 'fileText' },
  },
  eoi_submitted: {
    variant: 'action',
    icon: 'calendar',
    headline: 'Offer the client a time to talk',
    sub: "Clients don't share calendars — propose a couple of times to get ahead.",
    primary: { label: 'Propose meeting times', icon: 'calendar', action: 'propose-times' },
    secondary: { label: 'Send a message', icon: 'messageSquare' },
  },
  proposal_requested: {
    variant: 'action',
    icon: 'fileText',
    headline: 'Your proposal was requested — build it',
    sub: 'Lay out scope, milestones and pricing. You can save a draft and submit when ready.',
    primary: { label: 'Build proposal', icon: 'fileText' },
  },
  proposal_submitted: {
    variant: 'waiting',
    icon: 'clock',
    headline: 'Your proposal is with the client',
    sub: "They're reviewing it alongside others. Keep the conversation warm.",
    secondary: { label: 'Send a message', icon: 'messageSquare' },
  },
  // accepted / kickoff_approved: the KickoffBoard (BAL-291) owns ALL kickoff
  // messaging + actions for the winning expert, so no global nudge here.
};

/** The viewer is on the direct leg of a direct request (`view.onDirectLeg`). */
export interface DirectLeg {
  /** The client party — named, never the person, as their contact details are gated pre-EOI. */
  companyName: string;
  /**
   * The chosen expert has not acted on the request yet (`directExpertOwesChoice`), so their
   * `eoi_submitted` cell is the take-it-on-or-pass choice. Always `false` for the client.
   */
  owesChoice: boolean;
}

/**
 * Direct-leg overrides. The client chose the expert, so neither side may be told Balo did the
 * inviting.
 */
const DIRECT_CLIENT_NUDGES: NudgeMap = {
  experts_invited: {
    variant: 'waiting',
    icon: 'clock',
    headline: 'Your expert is reviewing your request',
    sub: "It went straight to the expert you chose. Their expression of interest will appear here once it's in.",
    secondary: { label: 'Message Balo', icon: 'messageSquare' },
  },
};

function directExpertInvitedNudge({ companyName }: DirectLeg): NudgeContent {
  return {
    variant: 'action',
    icon: 'send',
    headline: 'Sent to you directly — submit your expression of interest',
    sub: `${companyName} chose you for this one. A short, specific EOI starts the conversation.`,
    primary: { label: 'Write your EOI', icon: 'send' },
    secondary: { label: 'Re-read the brief', icon: 'fileText' },
  };
}

/**
 * The chosen expert on a direct request, before they act: born at `eoi_submitted` with an
 * automatic EOI, they never opted in, so the page leads with the choice. "Propose times" runs the
 * conversation stage's share-availability handler; "Pass on this project" opens the pass confirm.
 */
function directChoiceNudge({ companyName }: DirectLeg): NudgeContent {
  return {
    variant: 'action',
    icon: 'sparkles',
    headline: directChoiceHeadline(companyName),
    sub: 'Propose a couple of times to get started — or pass, and Balo will look for other experts.', // pending-MJ
    primary: { label: 'Propose times', icon: 'calendar', action: 'propose-times' },
    secondary: { label: 'Pass on this project', icon: 'x', action: 'pass' },
  };
}

/** Gated-expert nudge (before invite) — shown alongside the lock card. */
export const EXPERT_GATED_NUDGE: NudgeContent = {
  variant: 'waiting',
  icon: 'lock',
  headline: 'Not yet visible to you',
  sub: "This request is still with the client and Balo admin. You'll be notified by email if you're invited.",
};

const ADMIN_NUDGES: NudgeMap = {
  requested: {
    variant: 'action',
    icon: 'sparkles',
    headline: 'Triage this new request',
    sub: 'Invite experts now, or request an exploratory call to sharpen scope first.',
    primary: { label: 'Invite experts', icon: 'users' },
    secondary: { label: 'Request exploratory call', icon: 'calendar' },
  },
  exploratory_meeting_requested: {
    variant: 'action',
    icon: 'calendar',
    headline: 'Exploratory call requested — awaiting client booking',
    sub: 'Once scope is clear, invite experts.',
    primary: { label: 'Invite experts', icon: 'users' },
    secondary: { label: 'Mark call complete', icon: 'check' },
  },
  experts_invited: {
    variant: 'waiting',
    icon: 'clock',
    headline: 'Experts invited — awaiting EOIs',
    sub: 'Nudge a quiet expert or invite an alternate.',
    secondary: { label: 'Invite another', icon: 'plus' },
  },
  eoi_submitted: {
    variant: 'waiting',
    icon: 'clock',
    headline: 'Client & experts are connecting',
    sub: 'Step back in at proposals.',
    secondary: { label: 'View activity', icon: 'messageSquare' },
  },
  proposal_requested: {
    variant: 'waiting',
    icon: 'clock',
    headline: 'Proposals requested',
    sub: 'Awaiting submissions.',
  },
  proposal_submitted: {
    variant: 'waiting',
    icon: 'clock',
    headline: 'Client is reviewing proposals',
    sub: 'The acceptance + kickoff chase lands with you next.',
  },
  // accepted / kickoff_approved: the KickoffBoard (BAL-291) is the admin's first
  // CTA (settle + approve) and owns the kicked-off banner, so no global nudge here.
};

/**
 * BAL-720 — the admin's `requested` / `exploratory_meeting_requested` cells while nobody at the
 * client company has joined (ADR-1063): the same triage cell with the invite asking each expert
 * for a proposal straight away. Built from {@link ADMIN_NUDGES} so only the invite copy differs.
 */
const AWAITING_CLAIM_INVITE_CTA: NudgeButtonDescriptor = {
  label: 'Invite to send a proposal',
  icon: 'users',
};
const AWAITING_CLAIM_INVITE_SUB =
  'Nobody at the client has joined yet, so each expert you invite is asked for a proposal straight away.';
const ADMIN_AWAITING_CLAIM_NUDGES: NudgeMap = Object.fromEntries(
  (['requested', 'exploratory_meeting_requested'] as const).flatMap((status) => {
    const base = ADMIN_NUDGES[status];
    return base === undefined
      ? []
      : [[status, { ...base, sub: AWAITING_CLAIM_INVITE_SUB, primary: AWAITING_CLAIM_INVITE_CTA }]];
  })
);

const NUDGES_BY_LENS: Record<RequestLens, NudgeMap> = {
  client: CLIENT_NUDGES,
  expert: EXPERT_NUDGES,
  admin: ADMIN_NUDGES,
};

/**
 * Proposal-phase request statuses whose EXPERT cell must be keyed by the
 * viewer's RELATIONSHIP status, not the request aggregate (BAL-272): the
 * request status is max-progress, so once one expert's proposal is requested
 * every other expert's page would otherwise show a false "Build proposal"
 * commit prompt. `accepted`/`kickoff_approved` cells stay request-keyed.
 */
const RELATIONSHIP_KEYED_EXPERT_STATUSES = new Set<ProjectRequestStatus>([
  'eoi_submitted',
  'proposal_requested',
  'proposal_submitted',
]);

/**
 * The expert cell for the viewer's RELATIONSHIP status inside the proposal
 * phase — never the request-keyed aggregate (it reflects ANOTHER expert's
 * progress and would show this viewer a false prompt). `declined` and the
 * decided outcomes (`accepted`) are filtered upstream in {@link expertNudgeFor},
 * so in practice this maps:
 *  - `invited` → the experts_invited cell (their true next step is the EOI);
 *  - `eoi_submitted` on a direct request the expert has not acted on yet → the
 *    take-it-on-or-pass choice ({@link directChoiceNudge});
 *  - the three proposal-phase statuses → their own cells;
 *  - anything else → null (defensive; never fall back to the aggregate).
 */
function expertCellFor(
  viewerRelationshipStatus: RelationshipStatus,
  directLeg: DirectLeg | null
): NudgeContent | null {
  if (viewerRelationshipStatus === 'invited') {
    return directLeg === null
      ? (EXPERT_NUDGES['experts_invited'] ?? null)
      : directExpertInvitedNudge(directLeg);
  }
  if (viewerRelationshipStatus === 'eoi_submitted' && directLeg?.owesChoice === true) {
    return directChoiceNudge(directLeg);
  }
  if (
    viewerRelationshipStatus === 'eoi_submitted' ||
    viewerRelationshipStatus === 'proposal_requested' ||
    viewerRelationshipStatus === 'proposal_submitted'
  ) {
    return EXPERT_NUDGES[viewerRelationshipStatus] ?? null;
  }
  // declined / accepted — nothing to nudge inside the proposal phase
  // (accepted flips the REQUEST status out of this band anyway).
  return null;
}

/**
 * The client sent the viewer's proposal back. The relationship stays
 * `proposal_submitted` through the changes loop, so this cell keys on the open
 * change request — without it the expert reads "with the client" while the client
 * waits on them. The CTA wires itself (`action`): `WIRED` is keyed by REQUEST
 * status, which cannot tell this cell from the plain waiting one.
 */
function reviseProposalNudge(changeRequest: ThreadChangeRequestView): NudgeContent {
  return {
    variant: 'action',
    icon: 'fileText',
    ...reviseProposalCopy(changeRequest),
    primary: { label: 'Revise proposal', icon: 'fileText', action: 'build-proposal' },
  };
}

/**
 * The whole expert-lens page nudge, keyed on the viewer's OWN relationship —
 * never the request aggregate (max-progress; another expert's progress must not
 * change this viewer's cell). Routes the three BAL-286 / BAL-272 false-prompt
 * classes through one place so no request status can leak a stale cell:
 *
 *  1. `declined` → null at EVERY request status (BAL-286 item 2). DEFENSIVE
 *     CONTRACT, not the primary barrier: the live page already gates a declined
 *     expert out earlier — `resolveRequestLens` only matches a NON-declined
 *     relationship, so a dropped expert resolves to a `null` lens and the page
 *     `notFound()`s before this runs (`view.viewerRelationshipStatus` is never
 *     `declined` from the shell today). The guard keeps `nudgeFor` honest for any
 *     other caller and if that gating ever loosens: without it a `declined` viewer
 *     at `experts_invited` — outside the proposal-phase band below — would fall
 *     through to the request-keyed map and get a false "You're invited — submit
 *     your EOI" prompt for a thread they walked away from.
 *  2. DECIDED request (`accepted` / `kickoff_approved`) → suppressed by the
 *     viewer's OUTCOME, not the aggregate (BAL-286 item 1). The request status is
 *     max-progress, so a request-keyed accepted cell would prompt EVERY
 *     non-selected expert. The two outcomes own dedicated surfaces instead —
 *     winner → the KickoffBoard (right column); loser → the thread-level
 *     "went with another expert" cell — so the top nudge stays null for BOTH
 *     (`deriveThreadStage(viewerRelationshipStatus, status)` ∈ {'won','not_selected'}).
 *     Any future winner/loser page prompt MUST branch on that derived outcome
 *     here, never on `status`, or it lies to losing experts again.
 *  3. Proposal phase (`eoi_submitted` / `proposal_requested` / `proposal_submitted`)
 *     → keyed per-thread via {@link expertCellFor} (BAL-272 divergence fix) — except
 *     an open change request on the viewer's current proposal, which takes the
 *     revise cell ({@link reviseProposalNudge}) ahead of the plain waiting one.
 *
 * Anything else (pre-proposal request statuses — `experts_invited`, exploratory…)
 * can only carry an `invited` viewer here, so the request-keyed expert cell is
 * served as before.
 */
function expertNudgeFor(
  status: ProjectRequestStatus,
  viewerRelationshipStatus: RelationshipStatus,
  viewerChangeRequest: ThreadChangeRequestView | null,
  directLeg: DirectLeg | null
): NudgeContent | null {
  if (viewerRelationshipStatus === 'declined') return null;
  if (status === 'accepted' || status === 'kickoff_approved') return null;
  if (RELATIONSHIP_KEYED_EXPERT_STATUSES.has(status)) {
    if (viewerRelationshipStatus === 'proposal_submitted' && viewerChangeRequest !== null) {
      return reviseProposalNudge(viewerChangeRequest);
    }
    return expertCellFor(viewerRelationshipStatus, directLeg);
  }
  if (status === 'experts_invited' && directLeg !== null)
    return directExpertInvitedNudge(directLeg);
  return EXPERT_NUDGES[status] ?? null;
}

/**
 * The single privileged next step for a (lens, status) cell, or `null` when
 * there's nothing to nudge. Data-driven (no copy-pasted branches).
 *
 * For the EXPERT lens, pass the viewer's own `viewerRelationshipStatus` to key
 * the cell per-thread on the viewer's relationship rather than the request-keyed
 * aggregate (it carries another expert's progress and would show this viewer a
 * false prompt) — see {@link expertNudgeFor} for the full mapping (BAL-272 +
 * BAL-286). Without it (client/admin lenses, or an expert with no relationship)
 * the request status keys the map as before. `viewerChangeRequest` is the open
 * change request on the viewer-expert's own thread (`ConversationThreadView.changeRequest`).
 *
 * `directLeg` (set when `view.onDirectLeg`) swaps in the direct-request copy for the client
 * and the chosen expert, where the request-keyed cell would credit Balo with the invite.
 *
 * `awaitingClientClaim` (BAL-720, observer-only — the page never sets it for anyone else) swaps the admin's triage cells for the invite-to-propose copy.
 */
export function nudgeFor(
  lens: RequestLens,
  status: ProjectRequestStatus,
  viewerRelationshipStatus: RelationshipStatus | null = null,
  viewerChangeRequest: ThreadChangeRequestView | null = null,
  directLeg: DirectLeg | null = null,
  awaitingClientClaim = false
): NudgeContent | null {
  if (awaitingClientClaim) {
    const override = ADMIN_AWAITING_CLAIM_NUDGES[status];
    if (override !== undefined) return override;
  }
  if (lens === 'expert' && viewerRelationshipStatus !== null) {
    return expertNudgeFor(status, viewerRelationshipStatus, viewerChangeRequest, directLeg);
  }
  const direct = lens === 'client' && directLeg !== null ? DIRECT_CLIENT_NUDGES[status] : undefined;
  return direct ?? NUDGES_BY_LENS[lens][status] ?? null;
}
