'use client';

import Link from 'next/link';
import { Calendar, Check } from 'lucide-react';
import { BaloCard } from '@/components/balo/card/balo-card';
import { BookableSteps } from '@/components/balo/bookable-steps/bookable-steps';
import { useBookableSteps } from '@/components/balo/bookable-steps/use-bookable-steps';
import { bookableBlockerHref, type BookableStepsView } from '@/lib/expert/bookable-steps';
import { cn } from '@/lib/utils';

/**
 * BAL-706 — the expert's "let the client book a call with you" strip on an open case. The same
 * steps block as the EOI card, mounted where the expert is already mid-conversation. A calendar
 * connect started here returns to this case.
 *
 * Renders nothing when the expert is already bookable and completed nothing on this page, or when
 * the only thing left is outside the steps and nothing was completed here. After a step completes
 * and the refreshed view says bookable, it turns into a short confirmation; if the profile still
 * blocks booking it points at Settings instead.
 */
export function CaseBookableStrip({
  view,
  companyName,
  engagementId,
}: Readonly<{
  view: BookableStepsView;
  companyName: string;
  engagementId: string;
}>): React.JSX.Element | null {
  const state = useBookableSteps({ view, surface: 'case' });

  if (!state.visible) return null;

  const stepsDone = view.missing.length === 0;
  const profileHref = stepsDone && !view.bookable ? bookableBlockerHref(view) : null;
  if (stepsDone && !view.bookable && profileHref === null) return null;

  const bookable = view.bookable;
  const Icon = bookable ? Check : Calendar;
  const title = bookable
    ? `${companyName} can now book a call with you.`
    : `Let ${companyName} book a call with you`;
  const sub = bookable
    ? 'Book a call now shows on your profile and in this case.'
    : "Verify your mobile and connect a calendar, and they can pick a time you're free, right here.";
  const profileTitle = `One more thing: finish your profile so ${companyName} can book a call with you.`;

  return (
    <BaloCard
      as="section"
      id="case-bookable-strip"
      className="mt-4 p-6"
      aria-labelledby="case-bookable-strip-title"
    >
      <div className="flex items-center gap-3">
        <span
          className={cn(
            'flex h-9 w-9 shrink-0 items-center justify-center rounded-full',
            bookable ? 'bg-success/10 text-success' : 'bg-primary/10 text-primary'
          )}
        >
          <Icon className="h-4 w-4" />
        </span>
        <div className="min-w-0 flex-1">
          <p
            id="case-bookable-strip-title"
            tabIndex={-1}
            className="text-foreground text-sm font-semibold"
          >
            {profileHref === null ? title : profileTitle}
          </p>
          {profileHref === null ? (
            <p className="text-muted-foreground mt-0.5 text-[13px] leading-relaxed">{sub}</p>
          ) : (
            <p className="mt-0.5 text-[13px] leading-relaxed">
              <Link href={profileHref} className="text-primary font-medium hover:underline">
                Finish your profile
              </Link>
            </p>
          )}
        </div>
      </div>
      <div className="mt-4">
        <BookableSteps
          view={view}
          surface="case"
          state={state}
          companyName={companyName}
          returnTo={`/cases/${engagementId}`}
        />
      </div>
    </BaloCard>
  );
}
