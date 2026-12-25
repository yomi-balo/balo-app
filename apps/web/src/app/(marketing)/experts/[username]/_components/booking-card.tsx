'use client';

import { useEffect, useRef } from 'react';
import Link from 'next/link';
import {
  Video,
  Briefcase,
  MessageCircle,
  ChevronRight,
  Clock,
  ShieldCheck,
  Heart,
  Pause,
  Search,
} from 'lucide-react';
import { expertReplyLine } from '@balo/shared/experts';
import { Card } from '@/components/ui/card';
import { track, EXPERT_PROFILE_EVENTS } from '@/lib/analytics';
import { cn } from '@/lib/utils';

interface BookingCardProps {
  expertId: string;
  /** Dollars per minute, or null → "Rate on request". */
  rate: number | null;
  availableForWork: boolean;
  /**
   * Whether the expert can be booked for a call. When false (and the expert is available),
   * Message is the primary action and there is no Book button.
   */
  bookable: boolean;
  /** First name for the paused notice and message link. */
  firstName: string;
  /** The expert's vertical name ("Salesforce"), for the paused notice's "similar … experience". */
  verticalName: string;
  /** Expert-search link behind the paused card's primary "Find a similar expert". */
  similarExpertsHref: string;
  onBook: () => void;
  onStartProject: () => void;
  /** Paused only: opens the project panel already on Match. */
  onGetMatched: () => void;
  onMessage: () => void;
}

function OrDivider(): React.JSX.Element {
  return (
    <div className="my-4 flex items-center gap-3">
      <span className="bg-border/60 h-px flex-1" />
      <span className="text-muted-foreground/70 text-xs font-medium">or</span>
      <span className="bg-border/60 h-px flex-1" />
    </div>
  );
}

function QuoteRow({ onStartProject }: Readonly<{ onStartProject: () => void }>): React.JSX.Element {
  return (
    <button
      type="button"
      onClick={onStartProject}
      className="border-border flex w-full items-center gap-3 rounded-[11px] border px-3.5 py-3.5 text-left transition-colors hover:border-violet-500/40 hover:bg-violet-500/5 focus-visible:ring-2 focus-visible:ring-violet-500/40 focus-visible:outline-none"
    >
      <span className="flex h-9.5 w-9.5 shrink-0 items-center justify-center rounded-[10px] border border-violet-500/25 bg-violet-500/10 text-violet-600 dark:text-violet-400">
        <Briefcase className="h-4 w-4" />
      </span>
      <span className="flex-1">
        <span className="text-foreground block text-sm font-semibold">Request a quote</span>
        <span className="text-muted-foreground/70 block text-xs">
          Get a scoped proposal for larger work
        </span>
      </span>
      <ChevronRight className="text-muted-foreground/70 h-4 w-4" />
    </button>
  );
}

const PRIMARY_BUTTON_CLASS =
  'bg-primary text-primary-foreground hover:bg-primary/90 focus-visible:ring-ring flex w-full items-center justify-center gap-2 rounded-[11px] px-4 py-3.5 text-[15px] font-semibold shadow-sm transition hover:shadow-md focus-visible:ring-2 focus-visible:outline-none';

const TRUST_ROWS = [
  { icon: ShieldCheck, tone: 'text-success', text: 'Identity & certifications verified by Balo' },
  { icon: Heart, tone: 'text-pink-500', text: 'Money-back if your session falls short' },
] as const;

function impressionCtas(
  availableForWork: boolean,
  bookable: boolean
): readonly ('book' | 'project' | 'message' | 'find_similar' | 'match_project')[] {
  if (!availableForWork) return ['find_similar', 'match_project', 'message'];
  return bookable ? ['book', 'project', 'message'] : ['message', 'project'];
}

/**
 * Right-rail booking card. Position/order is CSS-only (single source of truth,
 * matching the grid's 820px breakpoint): below 820px it's `order-first` +
 * `relative` so the CTA surfaces first at FIRST PAINT (no hydration jump / CLS);
 * at ≥820px it sits in normal order and is `sticky`. CRITICAL: the card stays a
 * DIRECT child of the two-column grid (its scroll context) — wrapping it in a
 * positioned div would silently kill `position: sticky`.
 *
 * At ≥820px the inner Card floats up over the hero/nav via a negative top
 * margin (`-mt-[105px]`). The sticky `top` MUST stay >= that pull-up or the
 * pinned card is clipped at the viewport top: stuck card top = top − pull-up
 * (here 112 − 105 = 7px). Bump both together if you change the overlap.
 *
 * Three states. Bookable and available: Book a consultation, Request a quote, and a secondary
 * "Send a message first". Available but not bookable: Message is the primary action, with the
 * reply promise under it, then Request a quote; there is no Book button and no repeat of the
 * message link. Paused: alternatives to Book, unchanged.
 * Fires a `cta_impression` per CTA on mount.
 */
export function BookingCard({
  expertId,
  rate,
  availableForWork,
  bookable,
  firstName,
  verticalName,
  similarExpertsHref,
  onBook,
  onStartProject,
  onGetMatched,
  onMessage,
}: Readonly<BookingCardProps>): React.JSX.Element {
  const impressionFired = useRef(false);

  useEffect(() => {
    if (impressionFired.current) return;
    impressionFired.current = true;
    const ctas = impressionCtas(availableForWork, bookable);
    for (const cta of ctas) {
      track(EXPERT_PROFILE_EVENTS.PROFILE_CTA_IMPRESSION, { expert_id: expertId, cta });
    }
    if (!availableForWork) {
      track(EXPERT_PROFILE_EVENTS.BOOKING_UNAVAILABLE_SHOWN, { expert_id: expertId });
    }
  }, [expertId, availableForWork, bookable]);

  return (
    <div className="relative z-30 order-first flex flex-col gap-3.5 min-[820px]:sticky min-[820px]:top-28 min-[820px]:order-none">
      {/* Floats over the profile hero (sticky, negative margin), so it keeps a floating-layer shadow. */}
      <Card className="gap-0 overflow-hidden p-0 shadow-[0_12px_40px_rgba(27,26,68,0.12)] min-[820px]:-mt-[105px] dark:shadow-[0_12px_40px_rgba(0,0,0,0.4)]">
        {/* Rate header */}
        <div className="from-primary/5 border-border/60 border-b bg-gradient-to-br to-violet-500/5 px-6 pt-6 pb-5">
          {rate == null ? (
            <span className="text-foreground text-[22px] font-bold tracking-[-0.01em]">
              Rate on request
            </span>
          ) : (
            <div className="flex items-baseline gap-1.5">
              <span className="text-foreground font-mono text-[32px] font-bold tracking-[-0.02em] tabular-nums">
                A${rate.toFixed(2)}
              </span>
              <span className="text-muted-foreground/70 text-[15px] font-semibold">/ min</span>
            </div>
          )}
          <p className="text-muted-foreground mt-1.5 text-[13px]">
            {rate == null
              ? 'Message to discuss scope and pricing'
              : 'Pay only for the minutes you use · incl. service fee'}
          </p>
        </div>

        <div className="px-6 pt-5 pb-6">
          {/* Availability */}
          <div className="mb-4 flex items-center gap-2">
            {availableForWork ? (
              <>
                <span className="animate-pulse-dot bg-success h-2 w-2 rounded-full" />
                <span className="text-foreground text-[13px] font-semibold">
                  Available for new work
                </span>
              </>
            ) : (
              <>
                <span className="bg-paused-border h-2 w-2 rounded-full" />
                <span className="text-muted-foreground text-[13px] font-medium">
                  Not taking on new work right now
                </span>
              </>
            )}
          </div>

          {availableForWork && bookable && (
            <>
              <button type="button" onClick={onBook} className={PRIMARY_BUTTON_CLASS}>
                <Video className="h-4 w-4" /> Book a consultation
              </button>
              <OrDivider />
              <QuoteRow onStartProject={onStartProject} />
              <button
                type="button"
                onClick={onMessage}
                className="text-muted-foreground hover:text-foreground mt-3 flex w-full items-center justify-center gap-2 rounded-[10px] py-2.5 text-[13px] font-semibold transition-colors focus-visible:ring-2 focus-visible:ring-violet-500/40 focus-visible:outline-none"
              >
                <MessageCircle className="h-4 w-4" /> Send a message first
              </button>
            </>
          )}

          {availableForWork && !bookable && (
            <>
              <button type="button" onClick={onMessage} className={PRIMARY_BUTTON_CLASS}>
                <MessageCircle className="h-4 w-4" /> Message {firstName}
              </button>
              <p className="text-muted-foreground mt-2.5 flex items-center justify-center gap-1.5 text-[12.5px]">
                <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                {expertReplyLine(firstName)}
              </p>
              <OrDivider />
              <QuoteRow onStartProject={onStartProject} />
            </>
          )}

          {!availableForWork && (
            <>
              {/* Paused — never a disabled Book button; the primary slot offers alternatives. */}
              <div className="bg-paused-hatch border-paused-border mb-3.5 flex items-start gap-2.5 rounded-[11px] border px-3.5 py-3">
                <span className="bg-paused-border flex h-7 w-7 shrink-0 items-center justify-center rounded-lg">
                  <Pause className="text-muted-foreground h-3.5 w-3.5" aria-hidden="true" />
                </span>
                <div>
                  <p className="text-foreground text-[13.5px] leading-snug font-semibold">
                    {firstName} isn&apos;t taking on new work right now.
                  </p>
                  <p className="text-muted-foreground mt-0.5 text-[12.5px] leading-normal">
                    We can introduce you to someone with similar {verticalName} experience.
                  </p>
                </div>
              </div>

              <Link
                href={similarExpertsHref}
                onClick={() =>
                  track(EXPERT_PROFILE_EVENTS.PROFILE_CTA_CLICKED, {
                    expert_id: expertId,
                    cta: 'find_similar',
                  })
                }
                className="bg-primary text-primary-foreground hover:bg-primary/90 focus-visible:ring-ring flex w-full items-center justify-center gap-2 rounded-[11px] px-4 py-3.5 text-[15px] font-semibold shadow-sm transition hover:shadow-md focus-visible:ring-2 focus-visible:outline-none"
              >
                <Search className="h-4 w-4" aria-hidden="true" /> Find a similar expert
              </Link>

              <div className="my-4 flex items-center gap-3">
                <span className="bg-border/60 h-px flex-1" />
                <span className="text-muted-foreground/70 text-xs font-medium">or</span>
                <span className="bg-border/60 h-px flex-1" />
              </div>

              <button
                type="button"
                onClick={onGetMatched}
                className="border-border flex w-full items-center gap-3 rounded-[11px] border px-3.5 py-3.5 text-left transition-colors hover:border-violet-500/40 hover:bg-violet-500/5 focus-visible:ring-2 focus-visible:ring-violet-500/40 focus-visible:outline-none"
              >
                <span className="flex h-9.5 w-9.5 shrink-0 items-center justify-center rounded-[10px] border border-violet-500/25 bg-violet-500/10 text-violet-600 dark:text-violet-400">
                  <Briefcase className="h-4 w-4" />
                </span>
                <span className="flex-1">
                  <span className="text-foreground block text-sm font-semibold">
                    Get matched for a project
                  </span>
                  <span className="text-muted-foreground/70 block text-xs">
                    Our team introduces a matched expert, usually within one business day.
                  </span>
                </span>
                <ChevronRight className="text-muted-foreground/70 h-4 w-4" />
              </button>

              {/* Message link */}
              <button
                type="button"
                onClick={onMessage}
                className="text-muted-foreground hover:text-foreground mt-3 flex w-full items-center justify-center gap-2 rounded-[10px] py-2.5 text-[13px] font-semibold transition-colors focus-visible:ring-2 focus-visible:ring-violet-500/40 focus-visible:outline-none"
              >
                <MessageCircle className="h-4 w-4" /> Send {firstName} a message
              </button>
            </>
          )}
        </div>
      </Card>

      {/* Trust card */}
      <Card className="gap-0 px-5 py-4">
        {TRUST_ROWS.map((row, i) => (
          <div
            key={row.text}
            className={cn(
              'flex items-center gap-3',
              i === 0 ? 'border-border/60 border-b pb-3' : 'pt-3'
            )}
          >
            <row.icon className={cn('h-4 w-4 shrink-0', row.tone)} aria-hidden="true" />
            <span className="text-muted-foreground text-[13px]">{row.text}</span>
          </div>
        ))}
      </Card>
    </div>
  );
}
