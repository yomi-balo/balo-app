'use client';

import { useCallback, useState } from 'react';
import { useRouter } from 'next/navigation';
import * as Sentry from '@sentry/nextjs';
import { FolderOpen, Loader2, Share2 } from 'lucide-react';
import { toast } from 'sonner';
import type { ContactLanding } from '@balo/shared/project-requests';
import { Button } from '@/components/ui/button';
import { track, PROPOSAL_SHARING_EVENTS } from '@/lib/analytics';
import { continueSignedInContact } from '../_actions/continue-signed-in-contact';
import { ContactSignInDialog } from './contact-sign-in-dialog';
import { browserTimezone, isContactAction, type ContactViewSummary } from './contact-copy';

interface ContactActionProps {
  summary: ContactViewSummary;
  /** Whether the contact already holds a Balo session. */
  signedIn: boolean;
  /** The action whose sign-in opens on arrival; only the component that offers it opens it. */
  initialDialog?: ContactLanding | null;
}

interface ContactActionState {
  /** The landing whose sign-in dialog is open, if any. */
  dialog: ContactLanding | null;
  /** The landing being continued for a signed-in contact, if any. */
  pending: ContactLanding | null;
  choose: (landing: ContactLanding) => Promise<void>;
  closeDialog: () => void;
}

/**
 * One action click. A signed-in contact goes straight to the in-app landing (claiming the
 * company first when this account is the bound address); a signed-out contact gets the sign-in
 * dialog for that action.
 */
function useContactAction(
  { summary, signedIn, initialDialog = null }: ContactActionProps,
  offers: readonly ContactLanding[]
): ContactActionState {
  const router = useRouter();
  const [dialog, setDialog] = useState<ContactLanding | null>(
    initialDialog !== null && offers.includes(initialDialog) ? initialDialog : null
  );
  const [pending, setPending] = useState<ContactLanding | null>(null);

  const choose = useCallback(
    async (landing: ContactLanding): Promise<void> => {
      if (isContactAction(landing)) {
        track(PROPOSAL_SHARING_EVENTS.CONTACT_ACTION_CLICKED, {
          action: landing,
          signed_in: signedIn,
        });
      }
      if (!signedIn) {
        setDialog(landing);
        return;
      }
      setPending(landing);
      try {
        const result = await continueSignedInContact({
          token: summary.token,
          action: landing,
          timezone: browserTimezone(),
        });
        if (result.ok) {
          router.push(result.redirectTo);
          return;
        }
        if (result.error === 'sign_in_required') {
          setDialog(landing);
        } else {
          toast.error(result.message);
        }
      } catch (error) {
        Sentry.captureException(error);
        toast.error('Something went wrong. Try again.');
      }
      setPending(null);
    },
    [summary.token, signedIn, router]
  );

  const closeDialog = useCallback(() => setDialog(null), []);
  return { dialog, pending, choose, closeDialog };
}

const PROPOSAL_ACTIONS: readonly ContactLanding[] = ['accept', 'changes', 'message', 'call'];
const SHARE_ACTIONS: readonly ContactLanding[] = ['share'];
const PROJECT_ACTIONS: readonly ContactLanding[] = ['project'];

const LINK_BUTTON_CLASS =
  'text-primary hover:text-primary/80 focus-visible:ring-ring min-h-11 rounded-sm text-sm font-medium underline-offset-2 hover:underline focus-visible:ring-2 focus-visible:outline-none disabled:opacity-50';

/**
 * The four things a contact can do from the proposal, in the aside: accept, ask for changes, send
 * a message and book a free call. Each opens a sign-in card first, or goes straight to the in-app
 * page for a contact who is already signed in.
 */
export function ContactProposalActions(props: Readonly<ContactActionProps>): React.JSX.Element {
  const { summary, signedIn } = props;
  const { dialog, pending, choose, closeDialog } = useContactAction(props, PROPOSAL_ACTIONS);
  const expert = summary.expertFirstName;
  const busy = pending !== null;

  return (
    <div className="border-border bg-card flex flex-col gap-3 rounded-2xl border p-5">
      <div className="flex flex-col gap-1">
        <h2 className="text-foreground text-base font-semibold">Ready to go ahead?</h2>
        <p className="text-muted-foreground text-[13px] leading-relaxed">
          Accepting starts the project with {expert}.
          {!signedIn &&
            ' You\u2019ll sign in once, with your work Google or Microsoft account or a code we email you.'}
        </p>
      </div>
      <Button
        type="button"
        size="lg"
        className="min-h-11 w-full"
        disabled={busy}
        onClick={() => choose('accept')}
      >
        {pending === 'accept' && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
        Accept proposal
      </Button>
      <Button
        type="button"
        variant="outline"
        size="lg"
        className="min-h-11 w-full"
        disabled={busy}
        onClick={() => choose('changes')}
      >
        {pending === 'changes' && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
        Ask for changes
      </Button>
      <div className="flex flex-col items-center">
        <button
          type="button"
          className={LINK_BUTTON_CLASS}
          disabled={busy}
          onClick={() => choose('message')}
        >
          Message {expert}
        </button>
        <button
          type="button"
          className={LINK_BUTTON_CLASS}
          disabled={busy}
          onClick={() => choose('call')}
        >
          Book a free call with {expert}
        </button>
      </div>
      <ContactSignInDialog landing={dialog} summary={summary} onClose={closeDialog} />
    </div>
  );
}

/**
 * "Share with a colleague" in the header. Sharing is an in-app action, so a signed-out contact
 * signs in first (the share variant of the sign-in card) and lands with the share dialog open.
 */
export function ContactShareButton(props: Readonly<ContactActionProps>): React.JSX.Element {
  const { summary } = props;
  const { dialog, pending, choose, closeDialog } = useContactAction(props, SHARE_ACTIONS);
  return (
    <>
      <Button
        type="button"
        variant="outline"
        className="min-h-11"
        disabled={pending !== null}
        onClick={() => choose('share')}
      >
        {pending === 'share' ? (
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
        ) : (
          <Share2 className="h-4 w-4" aria-hidden="true" />
        )}
        Share with a colleague
      </Button>
      <ContactSignInDialog landing={dialog} summary={summary} onClose={closeDialog} />
    </>
  );
}

/**
 * The one action on an accepted proposal: open the project it started. A signed-out contact signs
 * in first (the project variant of the sign-in card); a signed-in one goes straight there.
 */
export function ContactOpenProjectAction(props: Readonly<ContactActionProps>): React.JSX.Element {
  const { summary } = props;
  const { dialog, pending, choose, closeDialog } = useContactAction(props, PROJECT_ACTIONS);
  return (
    <div className="border-border bg-card flex flex-col gap-3 rounded-2xl border p-5">
      <div className="flex flex-col gap-1">
        <h2 className="text-foreground text-base font-semibold">This proposal was accepted</h2>
        <p className="text-muted-foreground text-[13px] leading-relaxed">
          The project is under way with {summary.expertFirstName}. Pick up the conversation there.
        </p>
      </div>
      <Button
        type="button"
        size="lg"
        className="min-h-11 w-full"
        disabled={pending !== null}
        onClick={() => choose('project')}
      >
        {pending === 'project' ? (
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
        ) : (
          <FolderOpen className="h-4 w-4" aria-hidden="true" />
        )}
        Open the project
      </Button>
      <ContactSignInDialog landing={dialog} summary={summary} onClose={closeDialog} />
    </div>
  );
}
