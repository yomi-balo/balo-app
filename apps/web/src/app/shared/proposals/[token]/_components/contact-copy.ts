import {
  CONTACT_ACTIONS,
  type ContactAction,
  type ContactLanding,
} from '@balo/shared/project-requests';

/** What the contact view needs to word its actions and sign-in dialogs. Plain serialisable values. */
export interface ContactViewSummary {
  token: string;
  version: number;
  status: string;
  expertName: string;
  /** First name, or "your expert" when the proposal names no expert. */
  expertFirstName: string;
  expertOrg: string | null;
  additionalTermCount: number;
  /** The formatted total, for example "$3,000". */
  totalLabel: string;
  /** The pricing method, for example "Fixed price". */
  pricingLabel: string;
  companyName: string;
  recipientEmail: string;
  /** The Balo contact's full and first name; null when the sender's row is gone. */
  baloContactName: string | null;
  baloContactFirstName: string | null;
  /** The first name the link was sent to; null when the link names nobody. */
  contactFirstName: string | null;
}

/** The sign-in dialog's three variants. */
export type ContactDialogKind = 'accept' | 'talk' | 'share' | 'project';

const NO_EXPERT_NAME = 'Your expert';

/** The expert's first name for sentence copy, or "your expert" when the proposal names none. */
export function expertFirstNameOf(name: string): string {
  if (name === NO_EXPERT_NAME) return 'your expert';
  return name.split(' ')[0] ?? name;
}

/** One or two initials for the expert's avatar. */
export function initialsOf(name: string): string {
  const letters = name
    .split(' ')
    .filter((part) => part.length > 0)
    .slice(0, 2)
    .map((part) => part.charAt(0).toUpperCase());
  return letters.join('');
}

export function dialogKindOf(landing: ContactLanding): ContactDialogKind {
  if (landing === 'accept') return 'accept';
  if (landing === 'share') return 'share';
  if (landing === 'project') return 'project';
  return 'talk';
}

/** The action a landing records in analytics; `share` and `project` are not one of the four actions. */
export function isContactAction(landing: ContactLanding): landing is ContactAction {
  return (CONTACT_ACTIONS as readonly string[]).includes(landing);
}

/** The expert's additional terms, worded for the accept tick; empty when there are none. */
export function additionalTermsClause(expertFirstName: string, count: number): string {
  if (count <= 0) return '';
  const noun = count === 1 ? 'additional term' : 'additional terms';
  return ` and ${expertFirstName}'s ${noun}`;
}

export function dialogHeading(kind: ContactDialogKind, expertFirstName: string): string {
  if (kind === 'accept') return 'Accept the proposal';
  if (kind === 'share') return 'Sign in to share this proposal';
  if (kind === 'project') return 'Sign in to open the project';
  return `Sign in to talk to ${expertFirstName}`;
}

export function dialogLead(kind: ContactDialogKind, summary: ContactViewSummary): string {
  if (kind === 'accept') {
    const withWho =
      summary.expertOrg === null
        ? summary.expertName
        : `${summary.expertName} @ ${summary.expertOrg}`;
    return `${summary.totalLabel}, ${summary.pricingLabel.toLowerCase()}, with ${withWho}.`;
  }
  if (kind === 'share') {
    return "Share this proposal with a colleague once you're signed in. There's nothing to agree to until you accept.";
  }
  if (kind === 'project') {
    return 'Your project is ready. Sign in to pick up the conversation with your expert.';
  }
  return "Ask for changes, send a message or book a free call. There's nothing to agree to until you accept.";
}

export function signInAsLine(kind: ContactDialogKind): string {
  return kind === 'accept' ? 'Sign in to accept, as' : 'Sign in as';
}

export function codeCtaLabel(kind: ContactDialogKind): string {
  return kind === 'accept' ? 'Verify and accept' : 'Verify and continue';
}

export const SIGN_IN_NOTE =
  "Signing in confirms it's you. There's no password to set: next time, sign in the same way.";

/** The browser's IANA timezone, or null when it cannot be read. */
export function browserTimezone(): string | null {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || null;
  } catch {
    return null;
  }
}
