import type { ContactLanding } from '@balo/shared/project-requests';
import type { ProposalViewerStanding } from '@/lib/proposal-contact/viewer-standing';
import type { ContactViewSummary } from './contact-copy';

/** A standing the screen renders; the contact, a member and an un-onboarded viewer never reach it. */
export type StandingScreenStanding = Extract<
  ProposalViewerStanding,
  { kind: 'outsider' | 'read_only' | 'colleague' }
>;

export type StandingVariant =
  | 'outsider'
  | 'read_only'
  | 'join_accept'
  | 'join_other'
  | 'request'
  | 'request_pending';

/** What a standing screen button does when pressed. */
export type StandingButtonKind = 'join_accept' | 'join' | 'request' | 'switch' | 'back';

export interface StandingButton {
  kind: StandingButtonKind;
  label: string;
}

export interface StandingCopy {
  /** `muted` for a viewer who can only read; `primary` for one who can join. */
  tone: 'primary' | 'muted';
  heading: string;
  /** May hold {@link EMAIL_TOKEN}, which the screen replaces with the signed-in address. */
  sub: string;
  primary: StandingButton;
  secondary: StandingButton | null;
  foot: string;
  /** The proposal summary box. */
  showSummary: boolean;
  /** The terms tick that gates "Join and accept". */
  showTerms: boolean;
}

export const EMAIL_TOKEN = '{email}';

/** The landing worded as a verb phrase, for "Join {company} to {verb}". */
export function landingVerb(landing: ContactLanding, expertFirstName: string): string {
  switch (landing) {
    case 'accept':
      return 'accept';
    case 'changes':
      return 'ask for changes';
    case 'message':
      return `message ${expertFirstName}`;
    case 'call':
      return 'book a call';
    case 'share':
      return 'share this proposal';
    case 'project':
      return 'open the project';
  }
}

/** True while the proposal can still be accepted, so a screen may promise an accept. */
function acceptIsOpen(landing: ContactLanding, proposalStatus: string): boolean {
  return landing === 'accept' && proposalStatus === 'submitted';
}

/** The screen for `standing` on `landing`; an accept the proposal no longer offers reads as any other action. */
export function standingVariantOf(
  standing: StandingScreenStanding,
  landing: ContactLanding,
  proposalStatus: string
): StandingVariant {
  switch (standing.kind) {
    case 'outsider':
      return 'outsider';
    case 'read_only':
      return 'read_only';
    case 'colleague':
      if (standing.mode === 'request') {
        return standing.pendingRequest ? 'request_pending' : 'request';
      }
      return acceptIsOpen(landing, proposalStatus) ? 'join_accept' : 'join_other';
  }
}

export interface StandingCopyContext {
  summary: ContactViewSummary;
  landing: ContactLanding;
}

const BACK: StandingButton = { kind: 'back', label: 'Back to the proposal' };
const SWITCH: StandingButton = { kind: 'switch', label: 'Sign out and switch account' };

/** The Balo contact's full name with "@ Balo", or just "Balo" when the sender's row is gone. */
function senderOf(summary: ContactViewSummary): string {
  return summary.baloContactName === null ? 'Balo' : `${summary.baloContactName} @ Balo`;
}

/** Who the proposal was sent to, or the company's contact when the link names nobody. */
function recipientOf(summary: ContactViewSummary): string {
  return summary.contactFirstName ?? `${summary.companyName}'s contact`;
}

function joinAcceptFoot(summary: ContactViewSummary): string {
  const recipient = recipientOf(summary);
  const owner = summary.baloContactFirstName ?? 'Balo';
  return `${recipient} and ${owner} will be told you accepted. ${recipient} stays the owner of the ${summary.companyName} workspace.`;
}

/** An accept the proposal no longer offers can't be promised, so the heading just says "Join". */
function joinOtherHeading(summary: ContactViewSummary, landing: ContactLanding): string {
  if (landing === 'accept' && !acceptIsOpen(landing, summary.status))
    return `Join ${summary.companyName}`;
  return `Join ${summary.companyName} to ${landingVerb(landing, summary.expertFirstName)}`;
}

/** What to do once approved; an accept the proposal no longer offers isn't promised. */
function afterApproval(summary: ContactViewSummary, landing: ContactLanding): string {
  if (landing === 'accept' && !acceptIsOpen(landing, summary.status)) {
    return `You can read the proposal meanwhile, and open it again once you're approved.`;
  }
  return `You can read the proposal meanwhile. Once you're approved, open it again to ${landingVerb(landing, summary.expertFirstName)}.`;
}

const COPY_BUILDERS: Record<StandingVariant, (ctx: StandingCopyContext) => StandingCopy> = {
  outsider: ({ summary, landing }) => ({
    tone: 'muted',
    heading: `This proposal is for ${summary.companyName}`,
    sub: `You're signed in as ${EMAIL_TOKEN}. To ${landingVerb(landing, summary.expertFirstName)}, sign in with a ${summary.companyName} work address.`,
    primary: SWITCH,
    secondary: BACK,
    foot: `Not at ${summary.companyName}? You can still read the proposal. Ask ${senderOf(summary)} if you need to be added.`,
    showSummary: false,
    showTerms: false,
  }),
  read_only: ({ summary }) => ({
    tone: 'muted',
    heading: `This proposal is for ${summary.companyName}`,
    sub: `${summary.companyName} doesn't let people join from their work address, so you can read this proposal but not act on it.`,
    primary: BACK,
    secondary: SWITCH,
    foot: `Ask ${senderOf(summary)} if you need to be added.`,
    showSummary: false,
    showTerms: false,
  }),
  join_accept: ({ summary }) => ({
    tone: 'primary',
    heading: `Join ${summary.companyName} to accept`,
    sub: `${senderOf(summary)} sent this proposal to ${recipientOf(summary)}. You're signed in as ${EMAIL_TOKEN}, so you can accept it for ${summary.companyName} too.`,
    primary: { kind: 'join_accept', label: 'Join and accept' },
    secondary: { kind: 'join', label: 'Join without accepting' },
    foot: joinAcceptFoot(summary),
    showSummary: true,
    showTerms: true,
  }),
  join_other: ({ summary, landing }) => ({
    tone: 'primary',
    heading: joinOtherHeading(summary, landing),
    sub: `You're signed in as ${EMAIL_TOKEN}, which is on ${summary.companyName}'s domain, so you can join the ${summary.companyName} workspace.`,
    primary: { kind: 'join', label: `Join ${summary.companyName}` },
    secondary: BACK,
    foot: `${recipientOf(summary)} stays the owner of the ${summary.companyName} workspace.`,
    showSummary: true,
    showTerms: false,
  }),
  request: ({ summary }) => ({
    tone: 'primary',
    heading: `Ask to join ${summary.companyName}`,
    sub: `${summary.companyName} approves new members, so you can act once someone there approves you.`,
    primary: { kind: 'request', label: 'Ask to join' },
    secondary: BACK,
    foot: `You're signed in as ${EMAIL_TOKEN}. Your request goes to ${summary.companyName} to approve as soon as someone there can.`,
    showSummary: true,
    showTerms: false,
  }),
  request_pending: ({ summary, landing }) => ({
    tone: 'primary',
    heading: `Waiting for ${summary.companyName} to approve you`,
    sub: afterApproval(summary, landing),
    primary: BACK,
    secondary: SWITCH,
    foot: `Your request can be approved as soon as someone at ${summary.companyName} can. You're signed in as ${EMAIL_TOKEN}.`,
    showSummary: false,
    showTerms: false,
  }),
};

/** The words and buttons of one standing screen. */
export function standingCopy(variant: StandingVariant, ctx: StandingCopyContext): StandingCopy {
  return COPY_BUILDERS[variant](ctx);
}

/** The summary box's two lines: price and pricing method, then who delivers. */
export function summaryLines(summary: ContactViewSummary): { price: string; delivery: string } {
  const withWho =
    summary.expertOrg === null
      ? summary.expertName
      : `${summary.expertName} @ ${summary.expertOrg}`;
  return {
    price: `${summary.totalLabel}, ${summary.pricingLabel.toLowerCase()}`,
    delivery: withWho,
  };
}
