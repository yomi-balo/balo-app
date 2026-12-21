'use client';

import { useCallback, useRef, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import * as Sentry from '@sentry/nextjs';
import { Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import type { ProposalChangeSection } from '@balo/shared/project-requests';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import {
  askExpertToRevise,
  type AskToReviseError,
} from '@/app/(dashboard)/projects/[requestId]/proposal/[relationshipId]/_actions/ask-expert-to-revise';
import type { SendToClientCardView } from '@/lib/project-request/proposal/contact-send/types';
import { PROPOSAL_CHANGE_SECTION_OPTIONS } from '../change-section-options';
import { contactNameOf } from './send-to-client-status';

const NOTE_MAX = 4000;
const DEFAULT_SECTION: ProposalChangeSection = 'pricing';
const GENERIC_FAILURE = 'Could not ask for changes. Please try again.';

/** Refusals the page must reload to reflect: the proposal or the company moved on. */
const REFRESH_ON: ReadonlySet<AskToReviseError> = new Set(['company_joined', 'stale']);

function errorMessageOf(error: AskToReviseError, companyName: string): string {
  switch (error) {
    case 'company_joined':
      return `Someone at ${companyName} has joined, so they review proposals now. Refresh to see the latest.`;
    case 'stale':
      return 'This proposal has already moved on. Refresh to see the latest.';
    case 'forbidden':
      return "You don't have permission to ask for changes.";
    default:
      return GENERIC_FAILURE;
  }
}

interface AskToReviseDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  view: SendToClientCardView;
}

/**
 * The staff "Ask {expert} to revise" dialog (BAL-720, design ref screen 2). Staff pick the section
 * and write the note; nothing goes to the client. The server re-checks the capability and that
 * nobody has joined. Submitting blocks dismissal so an in-flight request cannot be orphaned; state
 * starts fresh on mount (the card remounts it per open), so a prior attempt never bleeds in.
 */
export function AskToReviseDialog({
  open,
  onOpenChange,
  view,
}: Readonly<AskToReviseDialogProps>): React.JSX.Element {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [section, setSection] = useState<ProposalChangeSection>(DEFAULT_SECTION);
  const [note, setNote] = useState('');
  const [noteError, setNoteError] = useState<string | null>(null);
  const noteRef = useRef<HTMLTextAreaElement>(null);

  const expert = view.expertFirstName;
  const contactFirst = contactNameOf(view.contact.firstName, 'the client');
  const viewerLabel = view.viewerFirstName === '' ? 'Balo' : `${view.viewerFirstName} @ Balo`;

  const handleOpenChange = useCallback(
    (next: boolean): void => {
      if (!pending) onOpenChange(next);
    },
    [pending, onOpenChange]
  );

  const handleSection = useCallback((value: string): void => {
    const match = PROPOSAL_CHANGE_SECTION_OPTIONS.find((option) => option.value === value);
    if (match) setSection(match.value);
  }, []);

  const handleNote = useCallback((event: React.ChangeEvent<HTMLTextAreaElement>): void => {
    setNote(event.target.value);
    setNoteError(null);
  }, []);

  const handleCancel = useCallback((): void => onOpenChange(false), [onOpenChange]);

  const handleSubmit = useCallback((): void => {
    if (pending) return;
    if (note.trim() === '') {
      setNoteError(`Add a note so ${expert} knows what to change.`);
      noteRef.current?.focus();
      return;
    }
    startTransition(async (): Promise<void> => {
      try {
        const result = await askExpertToRevise({
          requestId: view.requestId,
          relationshipId: view.relationshipId,
          proposalId: view.proposalId,
          section,
          note: note.trim(),
        });
        if (result.ok) {
          toast.success(
            `Asked ${result.expertFirstName === '' ? expert : result.expertFirstName} to revise`
          );
          onOpenChange(false);
          router.refresh();
          return;
        }
        toast.error(errorMessageOf(result.error, view.companyName));
        if (REFRESH_ON.has(result.error)) router.refresh();
      } catch (error) {
        Sentry.captureException(error, {
          tags: { feature: 'project_proposal', step: 'ask_expert_to_revise' },
        });
        toast.error(GENERIC_FAILURE);
      }
    });
  }, [pending, note, expert, view, section, onOpenChange, router]);

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent showCloseButton={!pending} className="gap-5 sm:max-w-[480px]">
        <DialogHeader className="text-left">
          <DialogTitle>Ask {expert} to revise</DialogTitle>
          <DialogDescription>
            Nothing goes to {contactFirst}. Only {expert} sees your note, by email and in the app;
            the client never reads it as text, just that Balo asked for a revision. Balo tells you
            when the new version is in.
          </DialogDescription>
        </DialogHeader>

        <div className="flex flex-col gap-1.5">
          <Label htmlFor="ask-revise-section">What needs work</Label>
          <Select value={section} onValueChange={handleSection} disabled={pending}>
            <SelectTrigger id="ask-revise-section" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {PROPOSAL_CHANGE_SECTION_OPTIONS.map((option) => (
                <SelectItem key={option.value} value={option.value}>
                  {option.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <div className="flex flex-col gap-1.5">
          <Label htmlFor="ask-revise-note">Note to {expert}</Label>
          <Textarea
            id="ask-revise-note"
            ref={noteRef}
            value={note}
            onChange={handleNote}
            disabled={pending}
            rows={5}
            maxLength={NOTE_MAX}
            aria-invalid={noteError === null ? undefined : true}
            aria-describedby="ask-revise-hint"
            placeholder={`For example: ${contactFirst} expects the price to include the data mapping workshop.`}
            className="min-h-28 resize-y"
          />
          {noteError === null ? (
            <p id="ask-revise-hint" className="text-muted-foreground text-sm">
              {expert} sees it from &ldquo;{viewerLabel}&rdquo;.{' '}
              {note.length.toLocaleString('en-AU')} / {NOTE_MAX.toLocaleString('en-AU')}
            </p>
          ) : (
            <p id="ask-revise-hint" role="alert" className="text-destructive text-sm">
              {noteError}
            </p>
          )}
        </div>

        <DialogFooter>
          <Button type="button" variant="outline" onClick={handleCancel} disabled={pending}>
            Cancel
          </Button>
          <Button type="button" onClick={handleSubmit} disabled={pending}>
            {pending ? <Loader2 className="size-4 animate-spin" aria-hidden="true" /> : null}
            Ask for changes
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
