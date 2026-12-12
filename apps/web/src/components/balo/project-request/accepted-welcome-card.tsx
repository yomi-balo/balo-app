'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Check } from 'lucide-react';
import { BaloCard } from '@/components/balo/card/balo-card';
import { Button } from '@/components/ui/button';
import { useClientBookCall } from './expert-call-bridge';

/** How the viewer signed in, when Balo knows it. Email-code sessions carry no label. */
export type WelcomeSignInMethod = 'google' | 'microsoft';

/** Server-resolved facts the welcome card shows. */
export interface AcceptedWelcomeView {
  expertName: string;
  expertFirstName: string;
  projectTitle: string;
  companyName: string;
  /** The amount the first invoice makes due on acceptance, formatted; `null` when nothing is due. */
  invoiceAmount: string | null;
  signInMethod: WelcomeSignInMethod | null;
}

const SIGN_IN_METHOD_LABEL: Record<WelcomeSignInMethod, string> = {
  google: 'Google',
  microsoft: 'Microsoft',
};

/** The query param that asks for this card, dropped once it is dismissed. */
const WELCOME_PARAM = 'welcome';

interface WelcomeStep {
  title: string;
  detail: string;
}

/** The next steps, opening with the first invoice only when something is due upfront. */
function stepsFor(view: AcceptedWelcomeView): WelcomeStep[] {
  const invoice: WelcomeStep[] =
    view.invoiceAmount === null
      ? []
      : [
          {
            title: 'Balo sends the first invoice',
            detail: `${view.invoiceAmount} is due on acceptance.`,
          },
        ];
  return [
    ...invoice,
    {
      title: `Book your kickoff call with ${view.expertFirstName}`,
      detail: 'Calls in a project are free. Pick a time that suits you both.',
    },
    {
      title: 'Bring in your team',
      detail: `Colleagues at ${view.companyName} can follow the project once they join the workspace.`,
    },
  ];
}

/**
 * The confirmation a client lands on after accepting a proposal from the emailed link: what
 * happens next, with the kickoff call one click away. Rendered above the conversation stage,
 * inside the call bridge, so "Book kickoff call" runs the stage's own booking handler.
 */
export function AcceptedWelcomeCard({
  view,
}: Readonly<{ view: AcceptedWelcomeView }>): React.JSX.Element | null {
  const [dismissed, setDismissed] = useState(false);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const bookCall = useClientBookCall();

  useEffect(() => {
    headingRef.current?.focus();
  }, []);

  const handleDismiss = useCallback((): void => {
    setDismissed(true);
    const url = new URL(globalThis.location.href);
    url.searchParams.delete(WELCOME_PARAM);
    globalThis.history.replaceState(globalThis.history.state, '', url);
  }, []);

  const handleBook = useCallback((): void => {
    bookCall?.();
  }, [bookCall]);

  if (dismissed) return null;

  const methodLabel = view.signInMethod === null ? null : SIGN_IN_METHOD_LABEL[view.signInMethod];

  return (
    <BaloCard as="section" aria-labelledby="accepted-welcome-heading" className="space-y-5 p-6">
      <div className="flex flex-col gap-2">
        <span
          className="bg-success/10 text-success mb-2 flex size-12 items-center justify-center rounded-2xl"
          aria-hidden="true"
        >
          <Check className="size-6" />
        </span>
        <h2
          id="accepted-welcome-heading"
          ref={headingRef}
          tabIndex={-1}
          className="text-foreground text-2xl font-semibold outline-none"
        >
          You&apos;ve accepted {view.expertFirstName}&apos;s proposal
        </h2>
        <p className="text-muted-foreground text-[15px] leading-relaxed">
          {view.projectTitle}. {view.expertName} and Balo both know, and the project is set up in{' '}
          {view.companyName}&apos;s workspace.
        </p>
      </div>

      <div className="border-border overflow-hidden rounded-xl border">
        <p className="text-muted-foreground px-4 pt-3.5 text-xs font-semibold tracking-wide uppercase">
          What happens next
        </p>
        <ol className="divide-border divide-y">
          {stepsFor(view).map((step, index) => (
            <li key={step.title} className="flex gap-3 px-4 py-3.5">
              <span
                className="bg-primary/10 text-primary flex size-6 shrink-0 items-center justify-center rounded-full text-xs font-semibold"
                aria-hidden="true"
              >
                {index + 1}
              </span>
              <div className="min-w-0">
                <p className="text-foreground text-sm font-semibold">{step.title}</p>
                <p className="text-muted-foreground text-sm leading-relaxed">{step.detail}</p>
              </div>
            </li>
          ))}
        </ol>
      </div>

      <div className="flex flex-wrap gap-3">
        <Button
          type="button"
          className="min-h-11 px-5"
          disabled={bookCall === null}
          onClick={handleBook}
        >
          Book kickoff call
        </Button>
        <Button type="button" variant="outline" className="min-h-11 px-5" onClick={handleDismiss}>
          Go to the project
        </Button>
      </div>

      {methodLabel !== null && (
        <p className="text-muted-foreground text-[13px]">
          You&apos;re signed in with {methodLabel}. Next time, sign in the same way.
        </p>
      )}
    </BaloCard>
  );
}
