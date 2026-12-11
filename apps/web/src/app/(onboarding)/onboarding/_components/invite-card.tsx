'use client';

import { useEffect, useRef, type ReactNode, type Ref, type RefObject } from 'react';
import { Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

type InviteCardTone = 'primary' | 'success' | 'muted';

const TILE_TONE: Record<InviteCardTone, string> = {
  primary: 'bg-primary text-primary-foreground',
  success: 'bg-success text-success-foreground',
  muted: 'bg-muted text-muted-foreground',
};

interface InviteCardProps {
  /** The 56px tile's content: the company initial or a lucide icon. */
  tile: ReactNode;
  tone?: InviteCardTone;
  heading: string;
  headingRef?: Ref<HTMLHeadingElement>;
  children: ReactNode;
}

/**
 * The tile, heading and body shared by every invite screen (the accept route's six states and the
 * onboarding company step's invited variant). The layout is the join branch of `company-step.tsx`,
 * so the two read as one flow.
 */
export function InviteCard({
  tile,
  tone = 'primary',
  heading,
  headingRef,
  children,
}: Readonly<InviteCardProps>): React.JSX.Element {
  return (
    <div className="flex w-full flex-col items-center text-center">
      <div
        aria-hidden="true"
        className={cn(
          'mb-5 flex h-14 w-14 items-center justify-center rounded-2xl text-2xl font-semibold',
          TILE_TONE[tone]
        )}
      >
        {tile}
      </div>
      <h1
        ref={headingRef}
        tabIndex={-1}
        className="text-foreground text-xl font-semibold outline-none sm:text-2xl"
      >
        {heading}
      </h1>
      {children}
    </div>
  );
}

export function teammatesLabel(count: number): string {
  return count === 1 ? '1 teammate' : `${count} teammates`;
}

export function InviteCardBody({ children }: Readonly<{ children: ReactNode }>): React.JSX.Element {
  return <p className="text-muted-foreground mt-2 max-w-md text-sm leading-relaxed">{children}</p>;
}

export function InviteCardAlert({ message }: Readonly<{ message: string }>): React.JSX.Element {
  return (
    <div
      role="alert"
      className="border-destructive/25 bg-destructive/10 text-destructive-strong mt-4 w-full max-w-sm rounded-lg border px-3 py-2.5 text-left text-sm"
    >
      {message}
    </div>
  );
}

export function InviteCardActions({
  children,
}: Readonly<{ children: ReactNode }>): React.JSX.Element {
  return <div className="mt-7 flex w-full max-w-sm flex-col gap-3">{children}</div>;
}

interface InvitePrimaryButtonProps {
  busy: boolean;
  busyLabel: string;
  onClick: () => void;
  children: ReactNode;
}

/** The h-11 primary action, with the busy label and disabled state every async control needs. */
export function InvitePrimaryButton({
  busy,
  busyLabel,
  onClick,
  children,
}: Readonly<InvitePrimaryButtonProps>): React.JSX.Element {
  return (
    <Button type="button" size="lg" onClick={onClick} disabled={busy} className="h-11 w-full">
      {busy ? (
        <span className="flex items-center" aria-live="polite">
          <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />
          {busyLabel}
        </span>
      ) : (
        children
      )}
    </Button>
  );
}

interface InviteSecondaryButtonProps {
  busy?: boolean;
  onClick: () => void;
  children: ReactNode;
}

/** The h-11 outline action ("Not now", "Back to dashboard"). */
export function InviteSecondaryButton({
  busy = false,
  onClick,
  children,
}: Readonly<InviteSecondaryButtonProps>): React.JSX.Element {
  return (
    <Button variant="outline" size="lg" onClick={onClick} disabled={busy} className="h-11 w-full">
      {children}
    </Button>
  );
}

export function InviteFoot({ children }: Readonly<{ children: ReactNode }>): React.JSX.Element {
  return <p className="text-muted-foreground mt-5 max-w-sm text-xs leading-relaxed">{children}</p>;
}

/**
 * A heading ref that takes focus on mount, so a screen reader lands on the new screen's title
 * (the same short delay as `company-step.tsx`, which lets the frame settle first).
 */
export function useFocusHeadingOnMount(): RefObject<HTMLHeadingElement | null> {
  const headingRef = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    const timer = setTimeout(() => headingRef.current?.focus(), 120);
    return () => clearTimeout(timer);
  }, []);
  return headingRef;
}
