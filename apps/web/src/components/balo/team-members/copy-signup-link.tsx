'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import * as Sentry from '@sentry/nextjs';
import { Check, Link2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

type CopyState = 'idle' | 'copied' | 'refused';

const LABEL: Readonly<Record<CopyState, string>> = {
  idle: 'Copy sign-up link',
  copied: 'Link copied',
  refused: 'Copy didn’t work',
};

const signupUrl = (): string => `${globalThis.location.origin}/signup`;

const SETTLE_MS = 2200;

interface CopySignupLinkProps {
  variant?: 'ghost' | 'outline';
}

/**
 * Copies this site's sign-up URL. The browser may refuse a clipboard write (insecure
 * context, denied permission); the button says so instead of claiming it worked, and the URL
 * appears in a selectable read-only field so it can still be copied by hand — that state does
 * not auto-reset. The failure goes to Sentry — a client component cannot use the web logger.
 */
export function CopySignupLink({
  variant = 'ghost',
}: Readonly<CopySignupLinkProps>): React.JSX.Element {
  const [state, setState] = useState<CopyState>('idle');
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(
    () => () => {
      if (timer.current !== null) clearTimeout(timer.current);
    },
    []
  );

  const settle = useCallback((next: CopyState) => {
    setState(next);
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = next === 'refused' ? null : setTimeout(() => setState('idle'), SETTLE_MS);
  }, []);

  const handleFocus = useCallback((event: React.FocusEvent<HTMLInputElement>) => {
    event.target.select();
  }, []);

  const copy = useCallback(async (): Promise<void> => {
    const clipboard = globalThis.navigator?.clipboard;
    if (clipboard === undefined) {
      settle('refused');
      return;
    }
    try {
      await clipboard.writeText(signupUrl());
      settle('copied');
    } catch (error) {
      Sentry.captureException(error);
      settle('refused');
    }
  }, [settle]);

  const handleClick = useCallback(() => {
    copy().catch((error: unknown) => Sentry.captureException(error));
  }, [copy]);

  const Icon = state === 'copied' ? Check : Link2;
  return (
    <div className="flex flex-col items-start gap-2">
      <Button
        type="button"
        variant={variant}
        size="sm"
        onClick={handleClick}
        className="min-h-11 gap-1.5 sm:min-h-8"
      >
        <Icon className="h-3.5 w-3.5" aria-hidden="true" />
        <span aria-live="polite">{LABEL[state]}</span>
      </Button>
      {state === 'refused' && (
        <Input
          readOnly
          value={signupUrl()}
          onFocus={handleFocus}
          aria-label="Sign-up link"
          className="h-11 w-full min-w-64 text-[13px] sm:h-9"
        />
      )}
    </div>
  );
}
