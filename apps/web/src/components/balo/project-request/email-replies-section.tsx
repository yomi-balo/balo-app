'use client';

import { useCallback, useState, useTransition } from 'react';
import { Loader2, Paperclip } from 'lucide-react';
import { toast } from 'sonner';
import * as Sentry from '@sentry/nextjs';
import { getEmailReplyAttachmentDownloadAction } from '@/app/(dashboard)/projects/[requestId]/_actions/get-email-reply-attachment-download';
import type {
  EmailReplyAttachmentView,
  EmailReplyView,
} from '@/lib/project-request/email-replies/load-email-replies';
import { formatRelativeTime } from '@/lib/format/relative-time';
import { deriveInitials } from '@/lib/format/initials';
import { formatBytes } from '@/components/balo/document-uploader/upload-file';
import { InitialsAvatar } from '@/components/balo/conversation/initials-avatar';
import { cn } from '@/lib/utils';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';

interface EmailRepliesSectionProps {
  requestId: string;
  replies: EmailReplyView[];
  /** A rule above the section, when the panel block before it doesn't already end in one. */
  separated?: boolean;
}

const DOWNLOAD_FAILED = "Couldn't download that file. Try again.";
const HELD_EXPLANATION =
  'Not from the contact, their company or their domain. Check before replying.';

const ABSOLUTE_TIME_FORMAT = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'UTC',
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
});

/** "9 Jul 2026, 14:05 UTC": fixed zone, so the server and client render the same string. */
function formatAbsoluteUtc(iso: string): string {
  return `${ABSOLUTE_TIME_FORMAT.format(new Date(iso))} UTC`;
}

/** What to call the sender in a prompt to them: first name, or the address when unnamed. */
function senderFirstNameOrAddress(reply: EmailReplyView): string {
  if (reply.senderName === reply.senderAddress) return reply.senderAddress;
  const [first] = reply.senderName.trim().split(/\s+/);
  return first === undefined || first.length === 0 ? reply.senderAddress : first;
}

/**
 * "Email replies" section of the staff Balo panel (BAL-697 / ADR-1064): what the client wrote
 * back to a proposal email, filed on the request. Mounted by `BaloPanel` only when the viewer
 * holds `VIEW_REQUEST_EMAIL_REPLIES` and at least one reply exists.
 *
 * ⚠ THE BODY IS UNTRUSTED CLIENT TEXT, RENDERED AS PLAIN TEXT. It goes through React's text
 * escaping inside a `whitespace-pre-wrap` paragraph: never `dangerouslySetInnerHTML`, never a
 * markdown renderer.
 *
 * Empty is hidden by the parent: replies are retrospective, and staff cannot create one.
 */
export function EmailRepliesSection({
  requestId,
  replies,
  separated = false,
}: Readonly<EmailRepliesSectionProps>): React.JSX.Element {
  const [downloadingId, setDownloadingId] = useState<string | null>(null);
  const [, startDownloadTransition] = useTransition();

  const handleDownload = useCallback(
    (attachmentId: string): void => {
      setDownloadingId(attachmentId);
      startDownloadTransition(async () => {
        try {
          const res = await getEmailReplyAttachmentDownloadAction({ requestId, attachmentId });
          if (res.ok) {
            globalThis.location.assign(res.url);
          } else {
            toast.error(DOWNLOAD_FAILED);
          }
        } catch (error) {
          Sentry.captureException(error);
          toast.error(DOWNLOAD_FAILED);
        } finally {
          setDownloadingId(null);
        }
      });
    },
    [requestId]
  );

  return (
    <section aria-label="Email replies" className={cn('px-4 py-3.5', separated && 'border-t')}>
      <p className="text-muted-foreground mb-2.5 text-xs font-semibold">Email replies</p>
      <div className="flex flex-col gap-3.5">
        {replies.map((reply) => (
          <ReplyRow
            key={reply.id}
            reply={reply}
            downloadingId={downloadingId}
            onDownload={handleDownload}
          />
        ))}
      </div>
    </section>
  );
}

/** One reply: avatar, sender + address + age, held badge, subject, plain-text body, attachments. */
function ReplyRow({
  reply,
  downloadingId,
  onDownload,
}: Readonly<{
  reply: EmailReplyView;
  downloadingId: string | null;
  onDownload: (attachmentId: string) => void;
}>): React.JSX.Element {
  const hasName = reply.senderName !== reply.senderAddress;
  const hasBody = reply.body.trim().length > 0;
  const senderLabel = senderFirstNameOrAddress(reply);
  const shownAtIso = reply.sentAtIso ?? reply.receivedAtIso;
  return (
    <article className="flex gap-2.5">
      <InitialsAvatar initials={deriveInitials(reply.senderName)} size="sm" />
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
          <span className="text-xs font-bold">{reply.senderName}</span>
          {hasName && (
            <span className="text-muted-foreground text-[11px] break-all">
              {reply.senderAddress}
            </span>
          )}
          <time
            dateTime={shownAtIso}
            title={formatAbsoluteUtc(shownAtIso)}
            className="text-muted-foreground text-[11px]"
          >
            {formatRelativeTime(shownAtIso)}
          </time>
          {reply.held && <Badge variant="warning">From an outside address</Badge>}
        </div>
        {reply.held && (
          <p className="text-muted-foreground mt-0.5 text-[11px]">{HELD_EXPLANATION}</p>
        )}
        {reply.subject !== null && reply.subject.length > 0 && (
          <p className="mt-0.5 text-xs font-semibold break-words">{reply.subject}</p>
        )}
        {hasBody ? (
          <p className="mt-0.5 text-sm leading-relaxed break-words whitespace-pre-wrap">
            {reply.body}
          </p>
        ) : (
          <p className="text-muted-foreground mt-0.5 text-sm">No message text</p>
        )}
        {reply.attachments.length > 0 && (
          <ul className="mt-2 flex flex-wrap gap-1.5" aria-label="Attachments">
            {reply.attachments.map((attachment) => (
              <li key={attachment.id}>
                <AttachmentChip
                  attachment={attachment}
                  senderLabel={senderLabel}
                  isDownloading={downloadingId === attachment.id}
                  onDownload={onDownload}
                />
              </li>
            ))}
          </ul>
        )}
      </div>
    </article>
  );
}

const CHIP_CLASS =
  'inline-flex min-h-11 max-w-full items-center gap-1.5 rounded-lg border px-2.5 text-xs';

/** One attachment: a download button once saved, otherwise a status chip. */
function AttachmentChip({
  attachment,
  senderLabel,
  isDownloading,
  onDownload,
}: Readonly<{
  attachment: EmailReplyAttachmentView;
  senderLabel: string;
  isDownloading: boolean;
  onDownload: (attachmentId: string) => void;
}>): React.JSX.Element {
  const size = attachment.sizeBytes === null ? '' : ` (${formatBytes(attachment.sizeBytes)})`;
  const label = `${attachment.fileName}${size}`;

  if (attachment.status === 'stored') {
    return (
      <Button
        type="button"
        variant="outline"
        size="sm"
        className={CHIP_CLASS}
        disabled={isDownloading}
        title={attachment.fileName}
        aria-label={`Download ${attachment.fileName}`}
        onClick={() => onDownload(attachment.id)}
      >
        {isDownloading ? (
          <Loader2 className="h-3 w-3 shrink-0 animate-spin" aria-hidden="true" />
        ) : (
          <Paperclip className="h-3 w-3 shrink-0" aria-hidden="true" />
        )}
        <span className="truncate">{label}</span>
      </Button>
    );
  }

  const stateCopy =
    attachment.status === 'pending'
      ? 'Saving… refresh in a moment'
      : `Couldn't be saved. Ask ${senderLabel} to send it again.`;
  const chipLabel = `${attachment.fileName} · ${stateCopy}`;
  return (
    <span className={`${CHIP_CLASS} text-muted-foreground`} title={chipLabel}>
      <Paperclip className="h-3 w-3 shrink-0" aria-hidden="true" />
      <span className="truncate">{chipLabel}</span>
    </span>
  );
}
