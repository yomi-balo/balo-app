'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import * as Sentry from '@sentry/nextjs';
import { Loader2, UserRound } from 'lucide-react';
import { toast } from 'sonner';
import type { ContactLanding } from '@balo/shared/project-requests';
import { BaloCard } from '@/components/balo/card/balo-card';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Logo } from '@/components/layout/logo';
import { clearSignedInClientState, useLogout } from '@/components/layout/use-logout';
import { analytics, AUTH_EVENTS, track } from '@/lib/analytics';
import { PROJECT_TERMS_PAGE_PATH } from '@/lib/legal/project-terms-versions';
import { joinCompanyFromProposal, requestToJoinFromProposal } from '../_actions/join-from-proposal';
import { switchContactAccount } from '../_actions/switch-contact-account';
import { additionalTermsClause, type ContactViewSummary } from './contact-copy';
import {
  EMAIL_TOKEN,
  standingCopy,
  standingVariantOf,
  summaryLines,
  type StandingButton,
  type StandingButtonKind,
  type StandingScreenStanding,
} from './standing-copy';

interface ContactStandingScreenProps {
  standing: StandingScreenStanding;
  action: ContactLanding;
  summary: ContactViewSummary;
  viewerEmail: string;
}

const TERMS_LINK_CLASS =
  'text-primary hover:text-primary/80 focus-visible:ring-ring rounded-sm underline underline-offset-2 focus-visible:ring-2 focus-visible:outline-none';

/** Focus the heading once, so a screen reader announces where the visitor landed. */
function useFocusOnMount(): React.RefObject<HTMLHeadingElement | null> {
  const ref = useRef<HTMLHeadingElement | null>(null);
  useEffect(() => {
    ref.current?.focus();
  }, []);
  return ref;
}

interface StandingActions {
  pending: StandingButtonKind | null;
  run: (kind: StandingButtonKind) => Promise<void>;
}

/** True once the action has started leaving the page, so the buttons stay locked until unmount. */
type Leaving = boolean;

interface ActionDeps {
  summary: ContactViewSummary;
  action: ContactLanding;
  termsAgreed: boolean;
}

/**
 * The server calls behind the screen's buttons. A refusal or a notice is toasted; a success moves
 * on (the in-app landing, a refresh for a filed request, or the sign-in the account switch opens).
 */
function useStandingActions({ summary, action, termsAgreed }: ActionDeps): StandingActions {
  const router = useRouter();
  const [pending, setPending] = useState<StandingButtonKind | null>(null);
  const { token } = summary;

  const join = useCallback(
    async (accept: boolean): Promise<Leaving> => {
      const result = await joinCompanyFromProposal({
        token,
        action,
        accept,
        termsAgreed: accept ? termsAgreed : undefined,
      });
      if (!result.ok) {
        toast.error(result.message);
        if (result.error === 'not_allowed') router.refresh();
        return false;
      }
      if (result.notice === undefined) {
        toast.success(`You've joined ${summary.companyName}.`);
      } else {
        toast.error(
          `You've joined ${summary.companyName}, but we couldn't accept yet: ${result.notice}`
        );
      }
      router.push(result.redirectTo);
      return true;
    },
    [token, action, termsAgreed, summary.companyName, router]
  );

  const request = useCallback(async (): Promise<void> => {
    const result = await requestToJoinFromProposal({ token, action });
    if (!result.ok) {
      toast.error(result.message);
      router.refresh();
      return;
    }
    toast.success(`We've asked ${summary.companyName} to approve you.`);
    router.refresh();
  }, [token, action, summary.companyName, router]);

  const switchAccount = useCallback(async (): Promise<Leaving> => {
    const result = await switchContactAccount({ token, action });
    if (!result.ok) {
      toast.error(result.message);
      return false;
    }
    track(AUTH_EVENTS.LOGOUT_COMPLETED, {});
    clearSignedInClientState();
    analytics.reset();
    globalThis.location.assign(result.redirectTo);
    return true;
  }, [token, action]);

  const run = useCallback(
    async (kind: StandingButtonKind): Promise<void> => {
      if (kind === 'back') return;
      setPending(kind);
      let leaving: Leaving = false;
      try {
        if (kind === 'request') await request();
        else if (kind === 'switch') leaving = await switchAccount();
        else leaving = await join(kind === 'join_accept');
      } catch (error) {
        Sentry.captureException(error);
        toast.error('Something went wrong. Try again.');
      }
      if (!leaving) setPending(null);
    },
    [join, request, switchAccount]
  );

  return { pending, run };
}

const TERMS_LABEL_ID = 'standing-accept-terms-label';

function TermsTick({
  summary,
  checked,
  onCheckedChange,
}: Readonly<{
  summary: ContactViewSummary;
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
}>): React.JSX.Element {
  return (
    <div className="mt-4 flex w-full max-w-[400px] items-start gap-3 text-left">
      <Checkbox
        id="standing-accept-terms"
        checked={checked}
        onCheckedChange={(value) => onCheckedChange(value === true)}
        className="mt-0.5"
      />
      <label
        id={TERMS_LABEL_ID}
        htmlFor="standing-accept-terms"
        className="text-foreground text-sm leading-relaxed"
      >
        For {summary.companyName}, I agree to the{' '}
        <a
          href={PROJECT_TERMS_PAGE_PATH}
          target="_blank"
          rel="noopener noreferrer"
          className={TERMS_LINK_CLASS}
        >
          Balo Project T&amp;Cs
          <span className="sr-only"> (opens in a new tab)</span>
        </a>
        {additionalTermsClause(summary.expertFirstName, summary.additionalTermCount)}.
      </label>
    </div>
  );
}

function SummaryBox({ summary }: Readonly<{ summary: ContactViewSummary }>): React.JSX.Element {
  const { price, delivery } = summaryLines(summary);
  return (
    <BaloCard className="bg-muted/50 mt-5 w-full max-w-[400px] px-4 py-3 text-left">
      <p className="text-foreground text-sm font-semibold">{price}</p>
      <p className="text-muted-foreground mt-0.5 text-sm">{delivery}</p>
    </BaloCard>
  );
}

function SubLine({
  sub,
  viewerEmail,
}: Readonly<{ sub: string; viewerEmail: string }>): React.JSX.Element {
  const [before, after] = sub.split(EMAIL_TOKEN);
  return (
    <>
      {before}
      {after !== undefined && (
        <>
          <b className="text-foreground font-medium [overflow-wrap:anywhere]">{viewerEmail}</b>
          {after}
        </>
      )}
    </>
  );
}

function FootLine({
  foot,
  viewerEmail,
}: Readonly<{ foot: string; viewerEmail: string }>): React.JSX.Element {
  return (
    <p className="text-muted-foreground mt-4 max-w-[400px] text-[13px] leading-relaxed">
      <SubLine sub={foot} viewerEmail={viewerEmail} />
    </p>
  );
}

interface ButtonProps {
  button: StandingButton;
  variant: 'default' | 'outline';
  token: string;
  busy: boolean;
  spinning: boolean;
  disabled: boolean;
  describedBy?: string;
  onPress: (kind: StandingButtonKind) => void;
}

function StandingActionButton({
  button,
  variant,
  token,
  busy,
  spinning,
  disabled,
  describedBy,
  onPress,
}: Readonly<ButtonProps>): React.JSX.Element {
  if (button.kind === 'back') {
    return (
      <Button asChild variant={variant} size="lg" className="min-h-11 w-full">
        <Link href={`/shared/proposals/${encodeURIComponent(token)}`}>{button.label}</Link>
      </Button>
    );
  }
  return (
    <Button
      type="button"
      variant={variant}
      size="lg"
      className="min-h-11 w-full"
      disabled={busy || disabled}
      aria-describedby={disabled ? describedBy : undefined}
      onClick={() => onPress(button.kind)}
    >
      {spinning && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
      {button.label}
    </Button>
  );
}

/**
 * The page a signed-in visitor who is not the bound address sees on the emailed proposal link
 * (BAL-696, screens 5b and 5c): a colleague on the company's verified domain joins (and accepts),
 * asks to join, or waits for approval; an outsider or a read-only colleague can only read.
 */
export function ContactStandingScreen({
  standing,
  action,
  summary,
  viewerEmail,
}: Readonly<ContactStandingScreenProps>): React.JSX.Element {
  const logout = useLogout();
  const headingRef = useFocusOnMount();
  const [termsAgreed, setTermsAgreed] = useState(false);
  const { pending, run } = useStandingActions({ summary, action, termsAgreed });

  const variant = standingVariantOf(standing, action, summary.status);
  const copy = standingCopy(variant, { summary, landing: action });
  const busy = pending !== null;
  const handleSignOut = useCallback(() => logout(), [logout]);
  const handlePress = useCallback(
    (kind: StandingButtonKind) => {
      run(kind).catch((error: unknown) => Sentry.captureException(error));
    },
    [run]
  );

  const needsTick = copy.showTerms && !termsAgreed;

  return (
    <div className="bg-background flex min-h-screen flex-col">
      <header className="flex items-center justify-between px-6 py-5">
        <Logo height={24} />
        <Button type="button" variant="ghost" className="min-h-11" onClick={handleSignOut}>
          Sign out
        </Button>
      </header>
      <main className="flex flex-1 flex-col items-center px-5 pt-8 pb-14 text-center">
        <div
          aria-hidden="true"
          className={
            copy.tone === 'muted'
              ? 'bg-muted text-muted-foreground mb-5 flex h-14 w-14 items-center justify-center rounded-2xl'
              : 'bg-primary text-primary-foreground mb-5 flex h-14 w-14 items-center justify-center rounded-2xl text-2xl font-semibold'
          }
        >
          {copy.tone === 'muted' ? (
            <UserRound className="h-6 w-6" />
          ) : (
            summary.companyName.charAt(0).toUpperCase()
          )}
        </div>
        <h1
          ref={headingRef}
          tabIndex={-1}
          className="text-foreground text-xl font-semibold tracking-tight outline-none sm:text-2xl"
        >
          {copy.heading}
        </h1>
        <p className="text-muted-foreground mt-2.5 max-w-[448px] leading-relaxed">
          <SubLine sub={copy.sub} viewerEmail={viewerEmail} />
        </p>
        {copy.showSummary && <SummaryBox summary={summary} />}
        {copy.showTerms && (
          <TermsTick summary={summary} checked={termsAgreed} onCheckedChange={setTermsAgreed} />
        )}
        <div className="mt-6 flex w-full max-w-[400px] flex-col gap-3">
          <StandingActionButton
            button={copy.primary}
            variant="default"
            token={summary.token}
            busy={busy}
            spinning={pending === copy.primary.kind}
            disabled={copy.primary.kind === 'join_accept' && needsTick}
            describedBy={TERMS_LABEL_ID}
            onPress={handlePress}
          />
          {copy.secondary !== null && (
            <StandingActionButton
              button={copy.secondary}
              variant="outline"
              token={summary.token}
              busy={busy}
              spinning={pending === copy.secondary.kind}
              disabled={false}
              onPress={handlePress}
            />
          )}
        </div>
        <FootLine foot={copy.foot} viewerEmail={viewerEmail} />
      </main>
    </div>
  );
}
