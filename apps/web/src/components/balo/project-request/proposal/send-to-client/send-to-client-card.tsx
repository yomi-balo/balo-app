'use client';

import { useCallback, useEffect, useState } from 'react';
import { AlertCircle, Clock, Eye, MailCheck, Send } from 'lucide-react';
import { BaloCard } from '@/components/balo/card/balo-card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import type { SendToClientCardView } from '@/lib/project-request/proposal/contact-send/types';
import { AskToReviseDialog } from './ask-to-revise-dialog';
import { SendToClientDialog } from './send-to-client-dialog';
import {
  changesRequestedLineOf,
  noDomainMessageOf,
  ownerReferenceOf,
  readyLineOf,
  sentStatusOf,
  type SentStatus,
} from './send-to-client-status';

interface SendToClientCardProps {
  view: SendToClientCardView;
}

const NO_OWNER_MESSAGE =
  'Assign a Balo owner to this request before sending. The email goes out from them, and replies go to them.';

/** `Proposal v2 from {expert} @ {org}`, the org omitted for an independent expert. */
function headingOf(view: SendToClientCardView): string {
  const org = view.expertOrgName === null ? '' : ` @ ${view.expertOrgName}`;
  return `Proposal v${view.proposalVersion} from ${view.expertName}${org}`;
}

/** Why Send is disabled, in the order staff fix them: no live owner, then no company domain. */
function blockedMessagesOf(view: SendToClientCardView): string[] {
  const messages: string[] = [];
  if (view.owner === null) messages.push(NO_OWNER_MESSAGE);
  if (view.companyDomains.length === 0) messages.push(noDomainMessageOf(view));
  return messages;
}

/** The card's status line: the revision in progress, the send status, or "Ready to send". */
function CardStatus({
  view,
  sentStatus,
  now,
}: Readonly<{
  view: SendToClientCardView;
  sentStatus: SentStatus | null;
  now: Date | null;
}>): React.JSX.Element {
  const { changesRequested } = view;
  if (changesRequested !== null) {
    return (
      <div className="text-muted-foreground mt-1 flex items-start gap-2 text-sm">
        <Clock className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
        <span>{changesRequestedLineOf(changesRequested, view.expertFirstName, now)}</span>
      </div>
    );
  }
  if (sentStatus === null) {
    return <p className="text-muted-foreground mt-1 text-sm">{readyLineOf(view)}</p>;
  }
  const StatusIcon = sentStatus.pill.label === 'Opened' ? Eye : MailCheck;
  return (
    <div className="text-muted-foreground mt-1 flex items-start gap-2 text-sm">
      <StatusIcon className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
      <span>{sentStatus.line}</span>
    </div>
  );
}

interface CardActionsProps {
  view: SendToClientCardView;
  sentStatus: SentStatus | null;
  blocked: boolean;
  onSend: () => void;
  onRevise: () => void;
}

/**
 * The right-hand side: a "Changes requested" pill while the expert revises (no buttons), else the
 * Sent/Opened pill, "Ask {expert} to revise" (only before the first send, while nobody has
 * joined) and Send or Resend.
 */
function CardActions({
  view,
  sentStatus,
  blocked,
  onSend,
  onRevise,
}: Readonly<CardActionsProps>): React.JSX.Element {
  if (view.changesRequested !== null) {
    return (
      <div className="flex shrink-0 items-center gap-2">
        <Badge variant="warning">Changes requested</Badge>
      </div>
    );
  }
  const isResend = view.sent !== null;
  const showRevise = view.canRevise && !isResend;
  return (
    <div className="flex shrink-0 flex-wrap items-center gap-2">
      {sentStatus === null ? null : (
        <Badge variant={sentStatus.pill.tone}>{sentStatus.pill.label}</Badge>
      )}
      {showRevise ? (
        <Button type="button" variant="outline" onClick={onRevise}>
          Ask {view.expertFirstName} to revise
        </Button>
      ) : null}
      {view.canSend ? (
        <Button
          type="button"
          variant={isResend ? 'outline' : 'default'}
          disabled={blocked}
          aria-describedby={blocked ? 'send-to-client-blocked' : undefined}
          onClick={onSend}
        >
          {isResend ? null : <Send className="size-4" aria-hidden="true" />}
          {isResend ? 'Resend' : 'Send to client'}
        </Button>
      ) : null}
    </div>
  );
}

/**
 * The staff "Send to client" card (BAL-694, design ref screen 2). Before a send it reads
 * "{total} · Ready to send" with the primary button, and, while nobody at the client has joined,
 * an outline "Ask {expert} to revise" beside it (BAL-720). While the expert revises it reads
 * "Changes requested" with no buttons. Afterwards the status line, a Sent or Opened pill, and
 * Resend, which opens the same dialog. With no Balo owner the button is disabled and says why,
 * and so is a company with no live domain (its contact could never accept the owner invite).
 * Without the capability there are no buttons, but the status still shows. `canSend` and
 * `canRevise` are only render hints: the actions re-resolve the capability live.
 */
export function SendToClientCard({ view }: Readonly<SendToClientCardProps>): React.JSX.Element {
  const [dialogOpen, setDialogOpen] = useState(false);
  // Remounts the dialogs on each open, so their forms start fresh without an effect.
  const [session, setSession] = useState(0);
  const [reviseOpen, setReviseOpen] = useState(false);
  const [reviseSession, setReviseSession] = useState(0);
  // `null` on the server pass and the first client pass, so both render the same untimed line;
  // after mount the dates and the expiry test use the browser's own zone and clock.
  const [now, setNow] = useState<Date | null>(null);
  useEffect(() => {
    setNow(new Date());
  }, []);

  const sentStatus =
    view.sent === null
      ? null
      : sentStatusOf(view.sent, view.contact.firstName, now, ownerReferenceOf(view));
  const { owner } = view;
  const blockedMessages = blockedMessagesOf(view);
  const blocked = blockedMessages.length > 0;

  const handleOpen = useCallback((): void => {
    setSession((current) => current + 1);
    setDialogOpen(true);
  }, []);

  const handleReviseOpen = useCallback((): void => {
    setReviseSession((current) => current + 1);
    setReviseOpen(true);
  }, []);

  const showBlocked = blocked && view.canSend && view.changesRequested === null;

  return (
    <BaloCard as="section" aria-label="Send to client" className="p-5">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <p className="font-semibold">{headingOf(view)}</p>
          <CardStatus view={view} sentStatus={sentStatus} now={now} />
        </div>
        <CardActions
          view={view}
          sentStatus={sentStatus}
          blocked={blocked}
          onSend={handleOpen}
          onRevise={handleReviseOpen}
        />
      </div>

      {showBlocked ? (
        <div id="send-to-client-blocked" className="text-warning-strong mt-3 flex flex-col gap-2">
          {blockedMessages.map((message) => (
            <p key={message} className="flex items-start gap-2 text-sm">
              <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
              {message}
            </p>
          ))}
        </div>
      ) : null}

      {owner === null || blocked || view.changesRequested !== null ? null : (
        <SendToClientDialog
          key={session}
          open={dialogOpen}
          onOpenChange={setDialogOpen}
          view={view}
          owner={owner}
          isResend={view.sent !== null}
        />
      )}

      {view.canRevise && view.sent === null && view.changesRequested === null ? (
        <AskToReviseDialog
          key={`revise-${reviseSession}`}
          open={reviseOpen}
          onOpenChange={setReviseOpen}
          view={view}
        />
      ) : null}
    </BaloCard>
  );
}

/** Shown in the card's place when loading it failed; the rest of the proposal page is intact. */
export function SendToClientCardUnavailable(): React.JSX.Element {
  return (
    <BaloCard as="section" aria-label="Send to client" className="p-5">
      <p role="alert" className="text-muted-foreground flex items-start gap-2 text-sm">
        <AlertCircle className="text-destructive mt-0.5 size-4 shrink-0" aria-hidden="true" />
        We couldn&apos;t load the send-to-client card just now. Refresh the page to try again.
      </p>
    </BaloCard>
  );
}
