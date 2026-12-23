'use client';

import { useEffect, useId, useRef } from 'react';
import Link from 'next/link';
import { CheckCircle2, MessageSquare } from 'lucide-react';
import { BaloCard } from '@/components/balo/card/balo-card';
import { InviteComposer } from '@/components/balo/team-members/invite-composer';
import { ProgressSteps } from '@/components/balo/project-request/client-progress-steps';
import type { ProgressStepView } from '@/lib/project-request/client-progress';
import type { InviteComposerData } from '@/lib/team-members/types';
import type { ProjectRequestSourceCase } from './project-request-panel';
import type { ProjectRouting } from './send-to-selector';

const REVIEW_HINT = 'Usually within one business day';

interface SentCopy {
  heading: string;
  subline: string;
  steps: ProgressStepView[];
}

/** The banner and tracker copy: Balo's team when matched, the named expert on a direct send. */
function sentCopy(routing: ProjectRouting, expertFirstName: string | undefined): SentCopy {
  const subline = "Great start. We'll take it from here.";
  if (routing === 'direct' && expertFirstName !== undefined) {
    return {
      heading: `Your brief is with ${expertFirstName}`,
      subline,
      steps: [
        { label: 'Brief sent' },
        { label: `${expertFirstName} is reviewing your brief` },
        { label: 'Get your proposal', hint: REVIEW_HINT },
      ],
    };
  }
  return {
    heading: 'Your brief is with Balo',
    subline,
    steps: [
      { label: 'Brief sent' },
      { label: 'Balo is reviewing your brief' },
      { label: 'Meet your matched expert', hint: REVIEW_HINT },
    ],
  };
}

interface InviteColleaguesCardProps {
  invites: InviteComposerData;
  onSent: (emails: string[]) => void;
}

function InviteColleaguesCard({
  invites,
  onSent,
}: Readonly<InviteColleaguesCardProps>): React.JSX.Element {
  const headingId = useId();
  return (
    <BaloCard as="section" aria-labelledby={headingId} className="space-y-3 p-5">
      <div className="space-y-1">
        <h3 id={headingId} className="text-base font-semibold">
          Invite colleagues to follow this project
        </h3>
        <p className="text-muted-foreground text-sm">
          Once they join {invites.partyName} on Balo, they can open this project too.
        </p>
      </div>
      <InviteComposer
        bare
        party="company"
        partyId={invites.partyId}
        partyName={invites.partyName}
        joinMode={invites.joinMode}
        domains={invites.domains}
        members={invites.members}
        waitingEmails={invites.waitingEmails}
        surface="request_sent"
        onSent={onSent}
      />
    </BaloCard>
  );
}

interface RequestSentStepProps {
  routing: ProjectRouting;
  expertFirstName: string | undefined;
  /** The invite composer's data, or `null` when the viewer can't invite (the card is omitted). */
  invites: InviteComposerData | null;
  onInvitesSent: (emails: string[]) => void;
  sourceCase?: ProjectRequestSourceCase;
}

/**
 * The done step of a client's request: who has the brief, a three-step tracker of what happens
 * next, an optional "Invite colleagues" card and the case link. The banner takes focus on mount so
 * a screen reader announces the result and the step scrolls into view.
 */
export function RequestSentStep({
  routing,
  expertFirstName,
  invites,
  onInvitesSent,
  sourceCase,
}: Readonly<RequestSentStepProps>): React.JSX.Element {
  const headingId = useId();
  const bannerRef = useRef<HTMLDivElement>(null);
  const copy = sentCopy(routing, expertFirstName);

  useEffect(() => {
    bannerRef.current?.focus();
  }, []);

  return (
    <div className="space-y-5 px-6 py-6">
      <div
        ref={bannerRef}
        role="group"
        tabIndex={-1}
        aria-labelledby={headingId}
        className="border-success/30 bg-success/10 flex gap-3 rounded-2xl border p-4 focus:outline-none"
      >
        <CheckCircle2 className="text-success-strong mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />
        <div className="space-y-0.5">
          <h3 id={headingId} className="text-base font-semibold">
            {copy.heading}
          </h3>
          <p className="text-muted-foreground text-sm">{copy.subline}</p>
        </div>
      </div>

      <ProgressSteps label="What happens next" steps={copy.steps} at={1} />

      {invites !== null && <InviteColleaguesCard invites={invites} onSent={onInvitesSent} />}

      {sourceCase !== undefined && (
        <p className="text-sm">
          <Link
            href={`/cases/${sourceCase.id}`}
            className="text-primary hover:text-primary/80 focus-visible:ring-ring inline-flex items-center gap-1.5 rounded-md font-semibold focus-visible:ring-2 focus-visible:outline-none"
          >
            <MessageSquare className="h-3.5 w-3.5" aria-hidden="true" />
            Linked to case: {sourceCase.title}
          </Link>
        </p>
      )}
    </div>
  );
}
