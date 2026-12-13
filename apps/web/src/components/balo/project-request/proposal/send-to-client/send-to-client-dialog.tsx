'use client';

import { useCallback, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { AlertCircle, Clock, Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { z } from 'zod';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { RichTextEditor, htmlToPlainText } from '@/components/balo/rich-text-editor';
import {
  sendProposalToContact,
  type SendProposalToContactError,
} from '@/app/(dashboard)/projects/[requestId]/proposal/[relationshipId]/_actions/send-to-contact';
import type {
  SendToClientCardView,
  SendToClientContact,
} from '@/lib/project-request/proposal/contact-send/types';
import { CONTACT_NOTE_MAX_TEXT_CHARS } from '@/lib/project-request/proposal/contact-send/note-limit';
import { SendToClientEmailPreview } from './send-to-client-email-preview';
import {
  contactNameOf,
  firstWordOf,
  formatDomainList,
  noDomainMessageOf,
  ownerReferenceOf,
} from './send-to-client-status';

/** The From line: who the email goes out as, and where a reply lands. */
function fromLineOf(owner: { name: string; firstName: string }, repliesFiled: boolean): string {
  const saved = repliesFiled ? ' and are saved with the request' : '';
  return `${owner.name} via Balo. Replies go to ${owner.firstName}${saved}.`;
}

interface SendToClientDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  view: SendToClientCardView;
  /** The Balo owner the email goes out as. The card only opens the dialog when one exists. */
  owner: { name: string; firstName: string };
  /** True when a live contact link exists; the fresh link replaces it. */
  isResend: boolean;
}

/**
 * What the toast says for each refusal that needs no context. `not_found` and
 * `no_pending_contact` also refresh. `domain_mismatch` and `no_domain` name the company and the
 * contact, so {@link errorMessageOf} words them.
 */
const ERROR_COPY: Record<
  Exclude<SendProposalToContactError, 'domain_mismatch' | 'no_domain'>,
  string
> = {
  validation: 'Check the name, email address and note, then try again.',
  not_found: 'This proposal has changed since the page loaded, so it was not sent. Refreshing.',
  forbidden: "You don't have permission to send proposals to clients.",
  email_change_forbidden:
    "You can't change the contact's email. Ask someone who can set up clients.",
  note_too_long: `The note is over ${CONTACT_NOTE_MAX_TEXT_CHARS.toLocaleString('en-US')} characters. Shorten it and try again.`,
  no_owner: 'Assign a Balo owner to this request before sending.',
  no_pending_contact:
    'This company no longer has a pending contact, so there is nobody to send to. Refreshing.',
  address_taken:
    'That address already has a member invite to this company. Use a different address, or cancel that invite first.',
  send_failed: "We couldn't send the proposal just now. Try again.",
};

function errorMessageOf(
  error: SendProposalToContactError,
  view: Pick<SendToClientCardView, 'companyName' | 'companyDomains' | 'contact'>
): string {
  if (error === 'domain_mismatch') {
    return `That address isn't on ${view.companyName}'s domain, so they couldn't join. Use their work address on ${formatDomainList(view.companyDomains)}.`;
  }
  if (error === 'no_domain') return noDomainMessageOf(view);
  return ERROR_COPY[error];
}

const ADDRESS_REFUSALS: ReadonlySet<SendProposalToContactError> = new Set([
  'address_taken',
  'domain_mismatch',
]);

const REFRESH_ON: ReadonlySet<SendProposalToContactError> = new Set([
  'not_found',
  'no_pending_contact',
]);

const emailSchema = z.email().max(254);

function isContactValid(contact: SendToClientContact): boolean {
  return (Object.keys(FIELD_ERRORS) as Array<keyof SendToClientContact>).every((key) =>
    isFieldValid(key, contact[key])
  );
}

const FIELD_ERRORS: Record<keyof SendToClientContact, string> = {
  firstName: 'Enter a first name.',
  lastName: 'Enter a last name.',
  email: 'Enter a valid email address.',
};

function isFieldValid(key: keyof SendToClientContact, value: string): boolean {
  const trimmed = value.trim();
  return key === 'email' ? emailSchema.safeParse(trimmed).success : trimmed !== '';
}

function sameAddress(a: string, b: string): boolean {
  return a.trim().toLowerCase() === b.trim().toLowerCase();
}

const FIELD_ROWS: ReadonlyArray<{
  key: keyof SendToClientContact;
  label: string;
  type: 'text' | 'email';
  autoComplete: string;
}> = [
  { key: 'firstName', label: 'First name', type: 'text', autoComplete: 'off' },
  { key: 'lastName', label: 'Last name', type: 'text', autoComplete: 'off' },
  { key: 'email', label: 'Email address', type: 'email', autoComplete: 'off' },
];

type ContactKey = keyof SendToClientContact;

function ErrorBanner({ message }: Readonly<{ message: string | null }>): React.JSX.Element | null {
  if (message === null) return null;
  return (
    <div
      role="alert"
      className="border-destructive/30 bg-destructive/10 flex items-start gap-2.5 rounded-lg border p-3"
    >
      <AlertCircle className="text-destructive mt-px size-4 shrink-0" aria-hidden="true" />
      <p className="text-foreground text-sm">{message}</p>
    </div>
  );
}

interface ContactFieldsProps {
  contact: SendToClientContact;
  pending: boolean;
  touched: ReadonlySet<ContactKey>;
  addressError: string | null;
  onChange: (key: ContactKey, value: string) => void;
  onBlur: (key: ContactKey) => void;
}

/** What the field shows: the server's address refusal (taken, or off the company's domain), else its validation once it was left. */
function fieldErrorOf(
  key: ContactKey,
  contact: SendToClientContact,
  touched: ReadonlySet<ContactKey>,
  addressError: string | null
): string | null {
  if (key === 'email' && addressError !== null) return addressError;
  if (touched.has(key) && !isFieldValid(key, contact[key])) return FIELD_ERRORS[key];
  return null;
}

/** The three contact inputs, each with an inline error wired by `aria-invalid`/`aria-describedby`. */
function ContactFields({
  contact,
  pending,
  touched,
  addressError,
  onChange,
  onBlur,
}: Readonly<ContactFieldsProps>): React.JSX.Element {
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      {FIELD_ROWS.map((field) => {
        const fieldError = fieldErrorOf(field.key, contact, touched, addressError);
        const inputId = `send-contact-${field.key}`;
        const errorId = `${inputId}-error`;
        return (
          <div
            key={field.key}
            className={
              field.key === 'email'
                ? 'flex flex-col gap-1.5 sm:col-span-2'
                : 'flex flex-col gap-1.5'
            }
          >
            <Label htmlFor={inputId}>{field.label}</Label>
            <Input
              id={inputId}
              type={field.type}
              autoComplete={field.autoComplete}
              value={contact[field.key]}
              disabled={pending}
              aria-invalid={fieldError === null ? undefined : true}
              aria-describedby={fieldError === null ? undefined : errorId}
              onChange={(event) => onChange(field.key, event.target.value)}
              onBlur={() => onBlur(field.key)}
            />
            {fieldError === null ? null : (
              <p id={errorId} className="text-destructive text-sm">
                {fieldError}
              </p>
            )}
          </div>
        );
      })}
    </div>
  );
}

interface NoteFieldProps {
  contactFirst: string;
  noteHtml: string;
  noteLength: number;
  pending: boolean;
  onChange: (html: string) => void;
}

/** The note editor with its live character counter. Inert while a send is in flight. */
function NoteField({
  contactFirst,
  noteHtml,
  noteLength,
  pending,
  onChange,
}: Readonly<NoteFieldProps>): React.JSX.Element {
  const tooLong = noteLength > CONTACT_NOTE_MAX_TEXT_CHARS;
  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-sm font-medium">
        Note to {contactFirst}{' '}
        <span className="text-muted-foreground font-normal">
          (optional, shown at the top of the email)
        </span>
      </span>
      <div inert={pending} aria-busy={pending}>
        <RichTextEditor
          variant="light"
          value={noteHtml}
          onChange={onChange}
          ariaLabel={`Note to ${contactFirst}`}
        />
      </div>
      <p
        id="send-note-hint"
        className={tooLong ? 'text-destructive text-sm' : 'text-muted-foreground text-sm'}
      >
        {noteLength.toLocaleString('en-US')} of{' '}
        {CONTACT_NOTE_MAX_TEXT_CHARS.toLocaleString('en-US')} characters
        {tooLong ? '. Shorten the note to send.' : ''}
      </p>
    </div>
  );
}

/**
 * The staff "Send {expert}'s proposal to {contact}" dialog (BAL-694, design ref screen 2), used
 * for the first send and for Resend. The contact can be corrected here: a changed address
 * cancels the old invite and replaces the old link, which the server does. A note, an optional
 * PDF, and an in-app preview of the email. Submitting disables everything and blocks dismissal,
 * so an in-flight send cannot be orphaned. Failures stay inline and as a toast, the dialog stays
 * open, and the note is kept. State starts fresh on mount: the card remounts it (a new `key`) on
 * every open, so a prior attempt never bleeds into the next and a `router.refresh()` never resets
 * a note being typed.
 */
export function SendToClientDialog({
  open,
  onOpenChange,
  view,
  owner,
  isResend,
}: Readonly<SendToClientDialogProps>): React.JSX.Element {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [contact, setContact] = useState<SendToClientContact>(view.contact);
  const [editingContact, setEditingContact] = useState(false);
  const [noteHtml, setNoteHtml] = useState('');
  const [attachPdf, setAttachPdf] = useState(true);
  const [previewing, setPreviewing] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [touched, setTouched] = useState<ReadonlySet<keyof SendToClientContact>>(new Set());
  const [addressError, setAddressError] = useState<string | null>(null);

  const handleOpenChange = useCallback(
    (next: boolean): void => {
      if (pending) return; // block Esc and backdrop dismissal mid-send
      onOpenChange(next);
    },
    [pending, onOpenChange]
  );

  const handleCancel = useCallback((): void => onOpenChange(false), [onOpenChange]);
  const handlePreview = useCallback((): void => setPreviewing(true), []);
  const handleBack = useCallback((): void => setPreviewing(false), []);
  const handleChangeContact = useCallback((): void => setEditingContact(true), []);
  const handleUndoChange = useCallback((): void => {
    setContact(view.contact);
    setEditingContact(false);
  }, [view.contact]);
  const handleAttachChange = useCallback(
    (checked: boolean | 'indeterminate'): void => setAttachPdf(checked === true),
    []
  );

  const handleFieldChange = useCallback((key: keyof SendToClientContact, value: string): void => {
    if (key === 'email') setAddressError(null);
    setContact((current) => ({ ...current, [key]: value }));
  }, []);

  const handleFieldBlur = useCallback(
    (key: keyof SendToClientContact): void => setTouched((current) => new Set(current).add(key)),
    []
  );

  const noteEmpty = htmlToPlainText(noteHtml).trim() === '';
  const emailChanged = !sameAddress(contact.email, view.contact.email);
  const noteLength = htmlToPlainText(noteHtml).trim().length;
  const noteTooLong = noteLength > CONTACT_NOTE_MAX_TEXT_CHARS;
  const canSend = !pending && isContactValid(contact) && !noteTooLong;
  const contactFirst = contactNameOf(contact.firstName, 'the client');
  const expertFirst = firstWordOf(view.expertName);
  const audience = ownerReferenceOf(view);

  const handleSend = useCallback((): void => {
    if (!canSend) return;
    setErrorMessage(null);
    setAddressError(null);
    // React 19 async transition: `pending` stays true for the whole in-flight action.
    startTransition(async (): Promise<void> => {
      try {
        const result = await sendProposalToContact({
          requestId: view.requestId,
          relationshipId: view.relationshipId,
          contact: {
            firstName: contact.firstName.trim(),
            lastName: contact.lastName.trim(),
            email: contact.email.trim(),
          },
          noteHtml: noteEmpty ? undefined : noteHtml,
          attachPdf,
        });
        if (result.ok) {
          toast.success(`Proposal sent to ${result.contactFirstName}`);
          onOpenChange(false);
          router.refresh();
          return;
        }
        const message = errorMessageOf(result.error, view);
        setErrorMessage(message);
        setAddressError(ADDRESS_REFUSALS.has(result.error) ? message : null);
        toast.error(message);
        if (REFRESH_ON.has(result.error)) router.refresh();
      } catch {
        setErrorMessage(ERROR_COPY.send_failed);
        toast.error(ERROR_COPY.send_failed);
      }
    });
  }, [canSend, view, contact, noteEmpty, noteHtml, attachPdf, onOpenChange, router]);

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent
        showCloseButton={!pending}
        className="max-h-[90vh] gap-5 overflow-y-auto sm:max-w-[600px]"
      >
        {previewing ? (
          <SendToClientEmailPreview
            contactFirstName={contactFirst}
            ownerName={owner.name}
            ownerFirstName={owner.firstName}
            repliesFiled={view.repliesFiled}
            proposalTitle={view.proposalTitle}
            proposalVersion={view.proposalVersion}
            expertName={view.expertName}
            expertOrgName={view.expertOrgName}
            summary={view.previewSummary}
            noteHtml={noteEmpty ? null : noteHtml}
            attachPdf={attachPdf}
            onBack={handleBack}
          />
        ) : (
          <>
            <div className="flex flex-col gap-1">
              <DialogTitle className="text-lg font-semibold">
                Send {expertFirst}&apos;s proposal to {contactFirst}
              </DialogTitle>
              <DialogDescription>
                {contactNameOf(contact.firstName, 'The client')} can read it without a Balo account.
                They sign in only when they accept, ask for changes or message {expertFirst}.
              </DialogDescription>
            </div>

            <ErrorBanner message={errorMessage} />

            <div className="border-border divide-border divide-y rounded-[10px] border">
              <div className="flex flex-col gap-2 px-4 py-3">
                <span className="text-muted-foreground text-sm">To</span>
                {editingContact ? (
                  <ContactFields
                    contact={contact}
                    pending={pending}
                    touched={touched}
                    addressError={addressError}
                    onChange={handleFieldChange}
                    onBlur={handleFieldBlur}
                  />
                ) : (
                  <span className="font-semibold [overflow-wrap:anywhere]">
                    {view.contact.firstName} {view.contact.lastName} · {view.contact.email}
                  </span>
                )}
                {emailChanged && (
                  <p className="text-muted-foreground text-sm">
                    Sending to a new address cancels the invite to {view.contact.email} and replaces
                    the old link.
                  </p>
                )}
                <p className="text-warning-strong text-sm">
                  Check this address. A typo sends the price to a stranger.
                </p>
                <div>
                  <Button
                    type="button"
                    variant="link"
                    size="sm"
                    className="h-auto min-h-11 px-1 py-2 sm:min-h-0 sm:p-0"
                    disabled={pending}
                    onClick={editingContact ? handleUndoChange : handleChangeContact}
                  >
                    {editingContact ? 'Undo changes' : 'Change'}
                  </Button>
                </div>
              </div>
              <div className="flex flex-col gap-0.5 px-4 py-3">
                <span className="text-muted-foreground text-sm">From</span>
                <span className="font-medium">{fromLineOf(owner, view.repliesFiled)}</span>
              </div>
            </div>

            <NoteField
              contactFirst={contactFirst}
              noteHtml={noteHtml}
              noteLength={noteLength}
              pending={pending}
              onChange={setNoteHtml}
            />

            <div className="flex items-start gap-2.5">
              <Checkbox
                id="send-attach-pdf"
                checked={attachPdf}
                onCheckedChange={handleAttachChange}
                disabled={pending}
                className="mt-0.5"
              />
              <Label htmlFor="send-attach-pdf" className="font-normal">
                <span>
                  Attach the proposal as a PDF{' '}
                  <span className="text-muted-foreground">(version {view.proposalVersion})</span>
                </span>
              </Label>
            </div>

            <div className="text-muted-foreground flex items-start gap-2 text-sm">
              <Clock className="mt-1 size-3.5 shrink-0" aria-hidden="true" />
              <span>
                Balo tells {audience} when {contactFirst} opens it on Balo, and reminds {audience}{' '}
                if it sits unopened for 3 days.
                {isResend ? ' The fresh link replaces the old one.' : ''}
              </span>
            </div>

            <DialogFooter className="items-center sm:justify-between">
              <Button
                type="button"
                variant="link"
                className="h-auto min-h-11 justify-start px-1 py-2 sm:min-h-0 sm:p-0"
                disabled={pending}
                onClick={handlePreview}
              >
                Preview the email
              </Button>
              <div className="flex gap-2.5">
                <Button type="button" variant="outline" disabled={pending} onClick={handleCancel}>
                  Cancel
                </Button>
                <Button type="button" disabled={!canSend} onClick={handleSend}>
                  {pending ? <Loader2 className="size-4 animate-spin" aria-hidden="true" /> : null}
                  Send proposal
                </Button>
              </div>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
