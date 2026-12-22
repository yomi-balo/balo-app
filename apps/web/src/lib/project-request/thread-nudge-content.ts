import {
  Briefcase,
  Calendar,
  Check,
  Clock,
  FileText,
  MessageSquare,
  PartyPopper,
  Zap,
  type LucideIcon,
} from 'lucide-react';
import { deliveryWorkspaceHref } from '@/lib/engagement/delivery-workspace-href';
import type { ProjectRequestStatus } from './resolve-request-lens';
import {
  requestStatusRank,
  reviseProposalCopy,
  type ConversationThreadView,
  type ThreadChangeRequestView,
} from './conversation-view-types';

/**
 * Per-thread nudge copy matrices (BAL-271 / A4) — the design reference's
 * `threadNudge` (client lens) + `expertSelfNudge` (expert lens), adapted to
 * real data: names interpolate `thread.expertFirstName`; the design's demo
 * "last message" sub is carried by `thread.latestMessagePreview`.
 *
 * Pure + client-safe. `reply` (focus composer), `call` (mock action), `build`
 * (open the proposal composer — BAL-288 / A6.2), `view` (open the proposal
 * surface) and `accept` (open the client review with the accept confirmation
 * up) are wired. `link` is a navigation (the delivery workspace) carrying its own `href`; a
 * button whose handler is absent renders nothing. `event` is a one-line timeline marker with no
 * card or buttons.
 *
 * KEYING (BAL-272): the pre-decision proposal cells (`eoi_submitted` /
 * `proposal_requested` / `proposal_submitted`) key off THIS THREAD's
 * `relationshipStatus` — A5 makes relationship statuses diverge across threads,
 * and the request status is the max-progress aggregate (another thread's
 * progress must never change this thread's copy). The `accepted` /
 * `kickoff_approved` cells stay REQUEST-keyed (the decision is request-level;
 * `stage` carries the per-thread outcome).
 */

export type ThreadNudgeAction = 'reply' | 'call' | 'build' | 'view' | 'accept';

interface ThreadNudgeButtonBase {
  label: string;
  icon: LucideIcon;
}

export type ThreadNudgeButton =
  | (ThreadNudgeButtonBase & { action: ThreadNudgeAction })
  | (ThreadNudgeButtonBase & { action: 'link'; href: string });

export interface ThreadNudgeContent {
  variant: 'action' | 'waiting' | 'commit' | 'done' | 'event';
  icon: LucideIcon;
  headline: string;
  sub?: string;
  /**
   * Composer placeholder override (design's `placeholder.prefill` mechanism) —
   * set on the client-lens unread nudge so the composer invites the reply.
   */
  composerPlaceholder?: string;
  /**
   * BAL-283 (round-1 W4) — an ABSOLUTE INSTANT plus its trailing clause, for the two
   * booked-call cells. Rendered by `<LocalDateTime>`; NEVER pre-formatted into `sub` here.
   *
   * ⚠⚠ THIS IS A HYDRATION FIX, NOT A REFACTOR. The previous code called
   * `new Intl.DateTimeFormat('en-US', {…})` with NO `timeZone` inside `deriveStageRender`, on
   * the first render of an SSR'd `'use client'` component — so the server formatted in UTC, the
   * browser re-formatted in local time, and every viewer outside UTC got a hydration mismatch.
   * `LocalDateTime`'s own docblock says closing exactly that gap is the entire reason it exists.
   * (CI runs `TZ=UTC`, so no test could ever have caught it.) The locale was wrong too — the
   * house locale is `en-AU`, which `LocalDateTime` uses.
   */
  subInstant?: { iso: string; suffix: string };
  primary?: ThreadNudgeButton;
  secondary?: ThreadNudgeButton;
  /**
   * BAL-283 — the de-emphasised "Share again" re-share affordance on the expert's waiting
   * cell (design's re-share case). Deliberately a THIRD slot, not folded into `secondary`:
   * "Send a message" and "Share again" are both legitimate secondary actions on that one
   * cell, and collapsing them would force a choice the design never makes. Text-link
   * treatment only — never button chrome — so it reads as harder to reach than the first
   * share (a deliberate anti-spam-click affordance).
   */
  tertiary?: ThreadNudgeButton;
}

/**
 * BAL-283 — the CLIENT PARTY's display label for expert-facing copy.
 *
 * ⚠ THE PARTY, NOT "the client" (round-1 MUST-FIX). CLAUDE.md: PROSPECTIVE copy — who can act,
 * who is being waited on — names the PARTY. "Waiting on the client" is identical across every
 * thread in an expert's inbox and tells them nothing; "Waiting on Northwind Industrial" does.
 * The generic string survives only as the fallback for a genuinely absent company name.
 */
function clientPartyLabel(clientCompanyName: string | null): string {
  const trimmed = clientCompanyName?.trim() ?? '';
  return trimmed.length > 0 ? trimmed : 'the client';
}

/** The client's `eoi_submitted` cells — booked call, reply, pick a time, or meet. */
function clientEoiNudge(
  thread: ConversationThreadView,
  name: string,
  preview: string | undefined
): ThreadNudgeContent {
  // BAL-283 — a live call beats everything else on this cell: nothing left to book, and
  // the message-momentum framing below no longer applies once a call exists.
  const [nextCall] = thread.upcomingCalls;
  if (nextCall !== undefined) {
    return {
      variant: 'done',
      icon: Calendar,
      headline: `Call booked with ${name}`,
      subInstant: {
        iso: nextCall.scheduledStartIso,
        suffix: " — you'll get a join link by email.",
      },
      secondary: { label: 'Send a message', icon: MessageSquare, action: 'reply' },
    };
  }
  // "Reply to keep momentum" while the LATEST message is the expert's — not just while
  // the unread dot shows (activating the tab clears the dot but the inbound message still
  // wants an answer), and never for a teammate's message (that's not "{name} sent").
  if (thread.latestMessageFromExpert) {
    return {
      variant: 'action',
      icon: MessageSquare,
      headline: `${name} sent a message — reply to keep momentum`,
      sub: preview,
      composerPlaceholder: `Reply to ${name}…`,
    };
  }
  // BAL-283 — once the expert has shared availability, the ask sharpens from a cold "meet
  // them" prompt to a specific "pick a time" — same handler (`call`), same live-availability
  // dialog; there is no separate "accept the expert's proposed times" path.
  if (thread.availabilitySharedAtIso !== null) {
    return {
      variant: 'action',
      icon: Calendar,
      headline: `${name} is free — pick a time`,
      sub: 'A quick intro call is the fastest way to gauge fit. Meetings are free.',
      primary: { label: 'Book a call', icon: Calendar, action: 'call' },
      secondary: { label: 'Reply by message', icon: MessageSquare, action: 'reply' },
    };
  }
  return {
    variant: 'action',
    icon: Calendar,
    headline: `Meet ${name} — they're keen to help`,
    sub: 'A quick intro call is the fastest way to gauge fit. Meetings are free.',
    primary: { label: `Book a call with ${name}`, icon: Calendar, action: 'call' },
    secondary: { label: 'Reply by message', icon: MessageSquare, action: 'reply' },
  };
}

/** The "open the workspace" link button — absent until the delivery engagement exists. */
function workspaceLink(
  label: string,
  deliveryEngagementId: string | null
): ThreadNudgeButton | undefined {
  if (deliveryEngagementId === null) return undefined;
  return {
    label,
    icon: Briefcase,
    action: 'link',
    href: deliveryWorkspaceHref(deliveryEngagementId),
  };
}

function clientNudge(
  status: ProjectRequestStatus,
  thread: ConversationThreadView,
  deliveryEngagementId: string | null
): ThreadNudgeContent | null {
  const name = thread.expertFirstName;
  const preview = thread.latestMessagePreview ?? undefined;
  // The status cells quote the latest message only when THIS thread's expert sent it — the
  // viewer's or a teammate's last word would read as if the expert had written it.
  const expertPreview = thread.latestMessageFromExpert ? preview : undefined;

  // BAL-702 — an expert the agency handed this proposal over from. Checked FIRST: its relationship
  // status is frozen at whatever the track reached, which would otherwise read as a live prompt.
  if (thread.stage === 'handed_over') {
    return {
      variant: 'done',
      icon: MessageSquare,
      headline: `${name} is no longer on this request`,
      sub: 'A teammate at the agency has taken it over. This earlier conversation stays here for your records.',
    };
  }

  // BAL-540 — the request closed. Checked BEFORE the decided-rank branch below: `closed`
  // outranks `accepted` (requestStatusRank), so without this arm a closed request whose
  // thread was `won` before the close would fall into the won cells below — the `accepted`
  // event marker or the `kickoff_approved` "Open project workspace" link — exactly the
  // pre-decision-nudge fail-open this ticket's reader sweep exists to close.
  if (status === 'closed') {
    return {
      variant: 'done',
      icon: MessageSquare,
      headline: 'This request was closed.',
      sub: 'The conversation stays here for your records.',
    };
  }

  // accepted / kickoff_approved — the REQUEST is decided; outcome cells come
  // first so a thread frozen mid-flight (e.g. still `eoi_submitted`) shows the
  // records copy, not a stale pre-decision prompt.
  if (requestStatusRank(status) >= requestStatusRank('accepted')) {
    if (thread.stage === 'not_selected') {
      return {
        variant: 'done',
        icon: MessageSquare,
        headline: `You didn't select ${name}`,
        sub: "They've been notified graciously. The conversation stays here for your records.",
      };
    }
    if (status === 'accepted') {
      return {
        variant: 'event',
        icon: PartyPopper,
        headline: `You chose ${name} for this project`,
      };
    }
    return {
      variant: 'done',
      icon: Zap,
      headline: 'Your project is underway',
      sub: `Milestones, files and updates from ${name} live in the workspace.`,
      primary: workspaceLink('Open project workspace', deliveryEngagementId),
    };
  }

  if (thread.relationshipStatus === 'eoi_submitted') {
    return clientEoiNudge(thread, name, preview);
  }

  if (thread.relationshipStatus === 'proposal_requested') {
    return {
      variant: 'waiting',
      icon: Clock,
      headline: `${name} is preparing the proposal`,
      sub: expertPreview,
      secondary: { label: 'Send a message', icon: MessageSquare, action: 'reply' },
    };
  }

  if (thread.relationshipStatus === 'proposal_submitted' && thread.changeRequest !== null) {
    return clientRevisingNudge(thread.changeRequest, name);
  }

  if (thread.relationshipStatus === 'proposal_submitted') {
    return {
      variant: 'commit',
      icon: Check,
      headline: `${name}'s proposal is ready`,
      sub: 'Read it in full, then accept it or ask for changes.',
      // Accept never binds from here — it opens the review with the confirmation up.
      primary: { label: `Accept ${name}'s proposal`, icon: Check, action: 'accept' },
      secondary: { label: 'View full proposal', icon: FileText, action: 'view' },
    };
  }

  return null;
}

/**
 * The client's cell while the expert revises. A Balo-raised request names Balo and never the
 * note: the client reads only that a revision was asked for.
 */
function clientRevisingNudge(
  changeRequest: ThreadChangeRequestView,
  expertName: string
): ThreadNudgeContent {
  const arrives = `ersion ${changeRequest.nextVersion} will appear here once it's in.`;
  const byBalo = changeRequest.raisedByBalo === true;
  return {
    variant: 'waiting',
    icon: Clock,
    headline: byBalo
      ? `Balo asked ${expertName} for a revision`
      : `${expertName} is revising the proposal`,
    sub: byBalo ? `V${arrives}` : `Changes requested — v${arrives}`,
    secondary: { label: 'Send a message', icon: MessageSquare, action: 'reply' },
  };
}

function reviseProposalNudge(changeRequest: ThreadChangeRequestView): ThreadNudgeContent {
  return {
    variant: 'action',
    icon: FileText,
    ...reviseProposalCopy(changeRequest),
    primary: { label: 'Revise proposal', icon: FileText, action: 'build' },
    secondary: { label: 'Send a message', icon: MessageSquare, action: 'reply' },
  };
}

function expertNudge(
  status: ProjectRequestStatus,
  thread: ConversationThreadView,
  clientCompanyName: string | null,
  deliveryEngagementId: string | null
): ThreadNudgeContent | null {
  const clientParty = clientPartyLabel(clientCompanyName);

  // BAL-540 — the request closed. Checked FIRST: `thread.stage` is `'request_closed'`, never
  // `'not_selected'`, once a request closes, so without this arm a closed request would fall
  // through to the pre-decision `relationshipStatus` cells below (the exact fail-open the
  // reader sweep exists to close).
  if (status === 'closed') {
    return {
      variant: 'done',
      icon: MessageSquare,
      headline: `${clientParty} closed this request.`,
      sub: 'The conversation stays here for your records.',
    };
  }

  // The expert lost the request — mirror the client's "records" framing
  // (the design's demo expert always wins, so this cell is Balo-added copy).
  if (thread.stage === 'not_selected') {
    return {
      variant: 'done',
      icon: MessageSquare,
      // ⚠ Sentence-initial, so it is left generic on purpose: `clientPartyLabel`'s fallback is
      // the lowercase `'the client'`, which would read as a typo at the start of a headline.
      // The BAL-283 cells that DO name the party are all mid-sentence.
      headline: 'The client went with another expert',
      sub: 'Thanks for engaging — the conversation stays here for your records.',
    };
  }

  // Request decided — the surviving (won) thread shows the REQUEST-keyed
  // kickoff cells regardless of its frozen relationship status.
  // Nothing is the expert's to do here: the kickoff checklist runs between the client and
  // Balo (billing details, then the upfront invoice when anything is due upfront).
  if (status === 'accepted') {
    return {
      variant: 'waiting',
      icon: Clock,
      headline: 'Proposal accepted — kickoff is on its way 🎉',
      sub: `Nothing for you to do yet — Balo is sorting billing with ${clientParty}, and you'll hear the moment the project kicks off.`,
      secondary: { label: 'Send a message', icon: MessageSquare, action: 'reply' },
    };
  }

  if (status === 'kickoff_approved') {
    return {
      variant: 'done',
      icon: Zap,
      headline: 'Kicked off — time to deliver',
      sub: 'Milestones are in the workspace. Mark them done as you go.',
      primary: workspaceLink('Open workspace', deliveryEngagementId),
    };
  }

  if (thread.relationshipStatus === 'eoi_submitted') {
    // BAL-283 — a live call beats everything else (both lenses share this precedence).
    const [nextCall] = thread.upcomingCalls;
    if (nextCall !== undefined) {
      return {
        variant: 'done',
        icon: Calendar,
        headline: 'Call booked',
        subInstant: {
          iso: nextCall.scheduledStartIso,
          suffix: ` with ${clientParty}.`,
        },
        secondary: { label: 'Send a message', icon: MessageSquare, action: 'reply' },
      };
    }
    // BAL-283 (Ruling 3) — "propose times" FINISHED the expert's job; this is explicitly
    // framed as complete, not pending-on-me (design's "why this is not a lesser action").
    if (thread.availabilitySharedAtIso !== null) {
      return {
        variant: 'waiting',
        icon: Clock,
        // ⚠ THE PARTY, NOT "the client" — see `clientPartyLabel`. This is the approved design's
        // exact cell: `Availability shared — waiting on {ClientParty}`.
        headline: `Availability shared — waiting on ${clientParty}`,
        sub: "They can book any open slot on your calendar. You'll be notified the moment they pick a time.",
        secondary: { label: 'Send a message', icon: MessageSquare, action: 'reply' },
        tertiary: { label: 'Share again', icon: Calendar, action: 'call' },
      };
    }
    return {
      variant: 'action',
      icon: Calendar,
      headline: `Offer ${clientParty} a time to talk`,
      sub: "Clients don't share calendars — propose a couple of times to get ahead.",
      primary: { label: 'Propose meeting times', icon: Calendar, action: 'call' },
      secondary: { label: 'Send a message', icon: MessageSquare, action: 'reply' },
    };
  }

  if (thread.relationshipStatus === 'proposal_requested') {
    return {
      variant: 'action',
      icon: FileText,
      headline: 'The client requested your proposal — build it',
      sub: 'Lay out scope, milestones and pricing. You can save a draft and submit when ready.',
      primary: { label: 'Build proposal', icon: FileText, action: 'build' },
    };
  }

  // The client sent the proposal back — the relationship stays `proposal_submitted`, so
  // without this cell the expert reads "with the client" while the client waits on them.
  if (thread.relationshipStatus === 'proposal_submitted' && thread.changeRequest !== null) {
    return reviseProposalNudge(thread.changeRequest);
  }

  if (thread.relationshipStatus === 'proposal_submitted') {
    return {
      variant: 'waiting',
      icon: Clock,
      headline: 'Your proposal is with the client',
      sub: "They're reviewing it alongside others. Keep the conversation warm.",
      secondary: { label: 'Send a message', icon: MessageSquare, action: 'reply' },
    };
  }

  return null;
}

/**
 * The single per-thread nudge for a (lens, request status, thread) cell.
 *
 * `clientCompanyName` is the CLIENT PARTY's display name, used only by the EXPERT lens (the
 * client already knows who they are). Optional so a caller that genuinely has no company name
 * degrades to the generic `'the client'`; the shipped call site always passes
 * `view.companyName`. `deliveryEngagementId` is the BAL-331 delivery engagement (null until
 * kickoff approves); it feeds the workspace link on the `kickoff_approved` cells.
 */
export function threadNudgeFor(
  lens: 'client' | 'expert',
  requestStatus: ProjectRequestStatus,
  thread: ConversationThreadView,
  clientCompanyName: string | null = null,
  deliveryEngagementId: string | null = null
): ThreadNudgeContent | null {
  if (lens === 'client') return clientNudge(requestStatus, thread, deliveryEngagementId);
  return expertNudge(requestStatus, thread, clientCompanyName, deliveryEngagementId);
}
