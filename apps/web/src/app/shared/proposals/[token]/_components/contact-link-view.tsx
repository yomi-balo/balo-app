import { redirect } from 'next/navigation';
import type { ContactLanding } from '@balo/shared/project-requests';
import type { SessionUser } from '@/lib/auth/session';
import { onboardingUrlFor } from '@/lib/auth/onboarding-return-to';
import { log } from '@/lib/logging';
import { contactLandingPath } from '@/lib/proposal-contact/return-to';
import {
  resolveProposalViewerStanding,
  type ProposalViewerStanding,
} from '@/lib/proposal-contact/viewer-standing';
import type { ProposalReviewDoc } from '@/components/balo/project-request/proposal/proposal-review-types';
import { ContactProposalView } from './contact-proposal-view';
import { ContactStandingScreen } from './contact-standing-screen';
import type { ContactViewSummary } from './contact-copy';
import type { StandingScreenStanding } from './standing-copy';

interface ContactLinkViewProps {
  summary: ContactViewSummary;
  doc: ProposalReviewDoc;
  provenance: string;
  /** Long-form date the link works until. */
  expiresOn: string;
  acceptedOnIso: string | null;
  expertOrgName: string | null;
  companyId: string;
  requestId: string;
  relationshipId: string;
  /** The signed-in visitor, or null. */
  viewer: Pick<SessionUser, 'id' | 'email' | 'onboardingCompleted'> | null;
  /** The action the visitor chose before landing here, from `?continue=`. */
  continueLanding: ContactLanding | null;
}

/**
 * A signed-in visitor who came to act sees where they stand with the company; any read failure
 * shows the proposal instead, since the join actions re-derive the standing themselves.
 */
async function standingOf(
  viewer: NonNullable<ContactLinkViewProps['viewer']>,
  summary: ContactViewSummary,
  companyId: string
): Promise<ProposalViewerStanding | null> {
  try {
    return await resolveProposalViewerStanding(viewer, {
      recipientEmail: summary.recipientEmail,
      companyId,
    });
  } catch (error) {
    log.error('Contact link standing could not be resolved', {
      userId: viewer.id,
      error: error instanceof Error ? error.message : String(error),
      stack: error instanceof Error ? error.stack : undefined,
    });
    return null;
  }
}

function isScreenStanding(standing: ProposalViewerStanding): standing is StandingScreenStanding {
  return (
    standing.kind === 'outsider' || standing.kind === 'read_only' || standing.kind === 'colleague'
  );
}

interface StandingViewInput {
  viewer: NonNullable<ContactLinkViewProps['viewer']>;
  landing: ContactLanding;
  summary: ContactViewSummary;
  companyId: string;
  requestId: string;
  relationshipId: string;
}

/**
 * The screen for where the visitor stands, or null when they should see the proposal (the bound
 * address, a member, or a failed read). A colleague who has not onboarded is sent through it,
 * where the domain-join step is the join.
 */
async function standingScreenFor(input: StandingViewInput): Promise<React.JSX.Element | null> {
  const { viewer, landing, summary } = input;
  const standing = await standingOf(viewer, summary, input.companyId);
  if (standing === null) return null;
  if (standing.kind === 'needs_onboarding') {
    redirect(onboardingUrlFor(contactLandingPath(landing, input.requestId, input.relationshipId)));
  }
  if (!isScreenStanding(standing)) return null;
  return (
    <ContactStandingScreen
      standing={standing}
      action={landing}
      summary={summary}
      viewerEmail={viewer.email}
    />
  );
}

/**
 * The emailed contact link's page. Without `?continue=` it is the proposal. With it, a signed-in
 * visitor who is not the bound address sees the screen for where they stand (BAL-696), a visitor
 * with no session sees the proposal with that action's sign-in open, and the bound address or a
 * member sees the proposal as before.
 */
export async function ContactLinkView({
  summary,
  doc,
  provenance,
  expiresOn,
  acceptedOnIso,
  expertOrgName,
  companyId,
  requestId,
  relationshipId,
  viewer,
  continueLanding,
}: Readonly<ContactLinkViewProps>): Promise<React.JSX.Element> {
  if (viewer !== null && continueLanding !== null) {
    const screen = await standingScreenFor({
      viewer,
      landing: continueLanding,
      summary,
      companyId,
      requestId,
      relationshipId,
    });
    if (screen !== null) return screen;
  }

  return (
    <ContactProposalView
      summary={summary}
      signedIn={viewer !== null}
      initialDialog={viewer === null ? continueLanding : null}
      doc={doc}
      provenance={provenance}
      expiresOn={expiresOn}
      acceptedOnIso={acceptedOnIso}
      expertOrgName={expertOrgName}
    />
  );
}
