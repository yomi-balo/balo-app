'use client';

import { ArrowLeft, FileText } from 'lucide-react';
import {
  proposalContactEmailPreviewLine,
  proposalContactEmailSubject,
  type ProposalContactEmailSummary,
} from '@balo/shared/notifications';
import { Button } from '@/components/ui/button';
import { DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { RichTextViewer } from '@/components/balo/rich-text-editor';

interface SendToClientEmailPreviewProps {
  contactFirstName: string;
  ownerName: string;
  ownerFirstName: string;
  /** True when a reply is saved with the request, so the footer says so. */
  repliesFiled: boolean;
  proposalTitle: string;
  proposalVersion: number;
  expertName: string;
  expertOrgName: string | null;
  summary: ProposalContactEmailSummary;
  /** The note as the editor holds it; `null` when empty. */
  noteHtml: string | null;
  attachPdf: boolean;
  onBack: () => void;
}

const META_LABEL_CLASS = 'text-muted-foreground text-xs font-medium';

/**
 * "Preview the email": an in-app approximation of what the contact receives, built from the same
 * pure copy helpers as the template (subject, preview line) and the same summary the publisher
 * sends. It is not the email's HTML. The panel is light in both themes, like the email itself.
 * "Opened" is never claimed here; the button is the contact's only way in.
 */
export function SendToClientEmailPreview({
  contactFirstName,
  ownerName,
  ownerFirstName,
  repliesFiled,
  proposalTitle,
  proposalVersion,
  expertName,
  expertOrgName,
  summary,
  noteHtml,
  attachPdf,
  onBack,
}: Readonly<SendToClientEmailPreviewProps>): React.JSX.Element {
  const preparedBy = expertOrgName === null ? expertName : `${expertName} @ ${expertOrgName}`;
  const summaryRows = [
    { label: 'Total', value: summary.total },
    { label: 'Estimated timeline', value: summary.timeline },
    { label: 'Payment', value: summary.payment },
  ];

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-1">
        <DialogTitle className="text-lg font-semibold">Preview of the email</DialogTitle>
        <DialogDescription>
          This is roughly what {contactFirstName} receives. The real email is laid out by
          Balo&apos;s email template.
        </DialogDescription>
      </div>

      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-sm">
        <dt className={META_LABEL_CLASS}>From</dt>
        <dd>{ownerName} via Balo</dd>
        <dt className={META_LABEL_CLASS}>Subject</dt>
        <dd>{proposalContactEmailSubject(proposalTitle)}</dd>
        <dt className={META_LABEL_CLASS}>Preview</dt>
        <dd>{proposalContactEmailPreviewLine(noteHtml, attachPdf)}</dd>
        {attachPdf ? (
          <>
            <dt className={META_LABEL_CLASS}>Attached</dt>
            <dd className="inline-flex items-center gap-1.5">
              <FileText className="size-3.5" aria-hidden="true" />
              Proposal PDF, version {proposalVersion}
            </dd>
          </>
        ) : null}
      </dl>

      <div className="border-border rounded-xl border bg-slate-100 p-3 sm:p-4">
        <div className="mx-auto flex max-w-[480px] flex-col gap-3 rounded-lg bg-white p-5 text-slate-900">
          <h2 className="text-xl font-semibold">Your proposal is ready to review</h2>
          <p className="text-sm text-slate-600">{ownerName} @ Balo sent it.</p>
          <p className="text-sm">Hi {contactFirstName},</p>

          {noteHtml === null ? null : (
            <div className="rounded-md border border-slate-200 bg-slate-50 p-3">
              <p className="text-xs font-semibold text-slate-600">A note from {ownerFirstName}</p>
              <RichTextViewer value={noteHtml} className="text-sm text-slate-900" />
            </div>
          )}

          <p className="text-sm">Prepared by {preparedBy}, a Salesforce expert vetted by Balo.</p>

          <div className="divide-y divide-slate-200 rounded-md border border-slate-200 text-sm">
            <div className="flex flex-col gap-0.5 bg-slate-50 px-3 py-2 sm:flex-row sm:justify-between sm:gap-4">
              <span className="text-slate-600">Proposal summary</span>
              <span className="font-medium sm:text-right">{proposalTitle}</span>
            </div>
            {summaryRows.map((row) => (
              <div
                key={row.label}
                className="flex flex-col gap-0.5 px-3 py-2 sm:flex-row sm:justify-between sm:gap-4"
              >
                <span className="text-slate-600">{row.label}</span>
                <span className="font-medium sm:text-right">{row.value}</span>
              </div>
            ))}
          </div>

          {attachPdf ? (
            <div className="flex items-start gap-3 rounded-md border border-slate-200 p-3">
              <span
                className="rounded bg-red-600 px-1.5 py-1 text-[10px] font-bold text-white"
                aria-hidden="true"
              >
                PDF
              </span>
              <span className="flex flex-col gap-0.5 text-sm">
                <span className="font-semibold">The full proposal is attached</span>
                <span className="text-xs text-slate-600">
                  For the best experience, and to ask for changes, review it on Balo with the button
                  below.
                </span>
              </span>
            </div>
          ) : null}

          <span className="bg-primary text-primary-foreground inline-flex w-fit items-center rounded-lg px-4 py-2 text-sm font-semibold">
            Review proposal on Balo
          </span>
          <p className="border-t border-slate-200 pt-3 text-xs text-slate-600">
            {repliesFiled
              ? `Questions? Reply to this email. It goes to ${ownerFirstName} and is saved with your proposal on Balo.`
              : `Questions? Reply to this email. It goes to ${ownerFirstName}.`}
          </p>
        </div>
      </div>

      <div className="flex justify-start">
        <Button type="button" variant="outline" onClick={onBack}>
          <ArrowLeft className="size-4" aria-hidden="true" />
          Back to editing
        </Button>
      </div>
    </div>
  );
}
