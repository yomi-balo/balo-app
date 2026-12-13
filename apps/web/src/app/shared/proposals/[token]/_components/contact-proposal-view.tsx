import { Download } from 'lucide-react';
import type { ContactLanding } from '@balo/shared/project-requests';
import { BaloCard } from '@/components/balo/card/balo-card';
import { buttonVariants } from '@/components/ui/button';
import { ProposalDoc } from '@/components/balo/project-request/proposal/proposal-doc';
import type { ProposalReviewDoc } from '@/components/balo/project-request/proposal/proposal-review-types';
import { cn } from '@/lib/utils';
import { SharedProposalHeader } from './shared-proposal-header';
import { SharedProposalBanner } from './shared-proposal-banner';
import { SharedProposalFooter } from './shared-proposal-footer';
import { SharedProposalReveal } from './shared-proposal-reveal';
import {
  ContactOpenProjectAction,
  ContactProposalActions,
  ContactShareButton,
} from './contact-proposal-actions';
import { initialsOf, type ContactViewSummary } from './contact-copy';

interface ContactProposalViewProps {
  summary: ContactViewSummary;
  signedIn: boolean;
  /** The action whose sign-in opens on arrival, when the visitor came to act while signed out. */
  initialDialog?: ContactLanding | null;
  doc: ProposalReviewDoc;
  provenance: string;
  /** Long-form date the link works until. */
  expiresOn: string;
  acceptedOnIso: string | null;
  expertOrgName: string | null;
}

/**
 * The contact's proposal page (BAL-695, screen 4): the shared document with the four actions in
 * the aside. Reading needs no account; every action opens a sign-in card. The actions appear
 * only while the proposal is open to act on (`submitted`); an accepted one offers just "Open the
 * project".
 */
export function ContactProposalView({
  summary,
  signedIn,
  initialDialog = null,
  doc,
  provenance,
  expiresOn,
  acceptedOnIso,
  expertOrgName,
}: Readonly<ContactProposalViewProps>): React.JSX.Element {
  const open = summary.status === 'submitted';
  const withdrawn = summary.status === 'withdrawn';
  const accepted = summary.status === 'accepted';

  return (
    <BaloCard className="overflow-hidden">
      <SharedProposalReveal index={0}>
        <SharedProposalHeader provenance={provenance} />
        <SharedProposalBanner
          status={summary.status}
          clientCompany={summary.companyName}
          expertOrg={expertOrgName ?? 'the expert'}
          acceptedOnIso={acceptedOnIso}
        />
        <div className="border-border flex flex-wrap justify-end gap-2 border-b px-5 py-3 sm:px-6">
          <a
            href={`/shared/proposals/${encodeURIComponent(summary.token)}/pdf`}
            className={cn(buttonVariants({ variant: 'outline' }), 'min-h-11')}
          >
            <Download className="h-4 w-4" aria-hidden="true" />
            Download PDF
          </a>
          <ContactShareButton summary={summary} signedIn={signedIn} initialDialog={initialDialog} />
        </div>
      </SharedProposalReveal>
      <SharedProposalReveal
        index={1}
        className={cn(
          'grid gap-6 p-5 sm:p-6 lg:grid-cols-[minmax(0,1fr)_300px]',
          withdrawn && 'opacity-75'
        )}
      >
        <div className="min-w-0">
          <ProposalDoc
            doc={doc}
            termsViewer={{ surface: 'shared', lens: 'anonymous' }}
            showSummaryCells
          />
        </div>
        <aside className="flex flex-col gap-4">
          {open && (
            <ContactProposalActions
              summary={summary}
              signedIn={signedIn}
              initialDialog={initialDialog}
            />
          )}
          {accepted && (
            <ContactOpenProjectAction
              summary={summary}
              signedIn={signedIn}
              initialDialog={initialDialog}
            />
          )}
          <div className="border-border bg-card flex items-center gap-3 rounded-2xl border p-4">
            <span
              aria-hidden="true"
              className="bg-primary/10 text-primary flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-sm font-semibold"
            >
              {initialsOf(summary.expertName)}
            </span>
            <div className="min-w-0">
              <p className="text-foreground text-sm font-semibold">{summary.expertName}</p>
              <p className="text-muted-foreground text-xs">
                {summary.expertOrg === null ? '' : `${summary.expertOrg}. `}Salesforce expert,
                vetted by Balo.
              </p>
            </div>
          </div>
          {summary.baloContactName !== null && summary.baloContactFirstName !== null && (
            <p className="text-muted-foreground px-1 text-xs leading-relaxed">
              Your Balo contact is {summary.baloContactName}. Reply to{' '}
              {summary.baloContactFirstName}&apos;s email any time.
            </p>
          )}
        </aside>
      </SharedProposalReveal>
      <SharedProposalReveal index={2}>
        <SharedProposalFooter
          version={summary.version}
          expiresOn={expiresOn}
          signedOut={!signedIn}
        />
      </SharedProposalReveal>
    </BaloCard>
  );
}
