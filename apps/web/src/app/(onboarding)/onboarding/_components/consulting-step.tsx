'use client';

import { forwardRef, useCallback, useEffect, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, Building2, Loader2, User } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { track, ONBOARDING_EVENTS } from '@/lib/analytics';
import { cn } from '@/lib/utils';
import { useCompleteAsExpert } from './use-complete-as-expert';

interface ConsultingStepProps {
  stepNumber: number;
  timezone?: string | null;
  /** "No, I'll manage my team": on to the agency set-up. */
  onManage: () => void;
  onBack: () => void;
  /** Non-null only for a signup that started at the anonymous /expert/apply wizard. */
  pendingApplyReturnTo?: string | null;
}

type Answer = 'yes' | 'no';

interface AnswerChoice {
  answer: Answer;
  Icon: typeof User;
  title: string;
  body: string;
  cta: string;
  /** Agency answers read in the agency tone (emerald); the consulting answer in the primary tone. */
  tone: 'primary' | 'agency';
}

const CHOICES: readonly AnswerChoice[] = [
  {
    answer: 'yes',
    Icon: User,
    title: "Yes, I'll consult",
    body: 'Apply as an expert. Balo reviews every application, then clients can find and book you.',
    cta: 'Apply',
    tone: 'primary',
  },
  {
    answer: 'no',
    Icon: Building2,
    title: "No, I'll manage my team",
    body: 'Set up your agency, bring your consultants in, and add the details Balo pays you into. No expert profile needed.',
    cta: 'Set up',
    tone: 'agency',
  },
];

const TONE: Record<AnswerChoice['tone'], { tile: string; cta: string; hover: string }> = {
  primary: {
    tile: 'bg-primary/10 text-primary',
    cta: 'text-primary',
    hover: 'hover:border-primary/30',
  },
  agency: {
    tile: 'bg-success/10 text-success',
    cta: 'text-success-strong',
    hover: 'hover:border-success/30',
  },
};

interface AnswerRowProps {
  choice: AnswerChoice;
  pending: boolean;
  disabled: boolean;
  onSelect: (answer: Answer) => void;
}

function AnswerRow({
  choice,
  pending,
  disabled,
  onSelect,
}: Readonly<AnswerRowProps>): React.JSX.Element {
  const tone = TONE[choice.tone];
  const { Icon } = choice;

  return (
    <button
      type="button"
      onClick={() => onSelect(choice.answer)}
      disabled={disabled}
      aria-busy={pending || undefined}
      className={cn(
        'bg-card focus-visible:ring-ring/50 flex w-full cursor-pointer items-center gap-4 rounded-xl border p-5 text-left outline-none',
        'transition-[border-color,opacity] duration-150 focus-visible:ring-[3px] disabled:cursor-default',
        !disabled && tone.hover,
        disabled && !pending && 'opacity-50'
      )}
    >
      <span
        aria-hidden="true"
        className={cn('flex size-11 shrink-0 items-center justify-center rounded-xl', tone.tile)}
      >
        <Icon className="size-5" />
      </span>
      <span className="flex min-w-0 flex-1 flex-col gap-1">
        <span className="text-foreground text-base font-semibold">{choice.title}</span>
        <span className="text-muted-foreground text-sm leading-normal">{choice.body}</span>
      </span>
      <span
        className={cn(
          'hidden shrink-0 items-center gap-1.5 text-sm font-semibold sm:inline-flex',
          tone.cta
        )}
      >
        {choice.cta}
        {pending ? (
          <Loader2 aria-hidden="true" className="size-4 animate-spin" />
        ) : (
          <ArrowRight aria-hidden="true" className="size-4" />
        )}
      </span>
    </button>
  );
}

/**
 * BAL-699 — "Will you take on client work yourself?", between the Become-an-Expert pick and the
 * rest of expert onboarding. "Yes" completes onboarding and goes to the application, exactly as
 * the Become-an-Expert pick did before; "No" goes on to the agency set-up.
 */
export const ConsultingStep = forwardRef<HTMLHeadingElement, ConsultingStepProps>(
  function ConsultingStep(
    { stepNumber, timezone, onManage, onBack, pendingApplyReturnTo = null },
    ref
  ) {
    const [selected, setSelected] = useState<Answer | null>(null);
    // Closes the same-tick double-fire window the next render's `selected` leaves open.
    const answeredRef = useRef(false);

    const releaseSelection = useCallback((): void => {
      answeredRef.current = false;
      setSelected(null);
    }, []);

    const completeAsConsultant = useCompleteAsExpert({
      step: 'consulting',
      stepNumber,
      value: 'yes',
      timezone,
      pendingApplyReturnTo,
      onFailure: releaseSelection,
    });

    useEffect(() => {
      track(ONBOARDING_EVENTS.STEP_VIEWED, { step: 'consulting', step_number: stepNumber });
    }, [stepNumber]);

    function handleSelect(answer: Answer): void {
      if (answeredRef.current || completeAsConsultant.isPending) return;
      answeredRef.current = true;
      setSelected(answer);

      if (answer === 'yes') {
        completeAsConsultant.start();
        return;
      }
      track(ONBOARDING_EVENTS.STEP_COMPLETED, {
        step: 'consulting',
        step_number: stepNumber,
        value: 'no',
      });
      onManage();
    }

    const locked = selected !== null || completeAsConsultant.isPending;

    return (
      <div className="flex w-full flex-col">
        <div className="text-center">
          <h1
            ref={ref}
            tabIndex={-1}
            className="text-foreground text-2xl font-semibold tracking-[-0.02em] outline-none sm:text-3xl"
          >
            Will you take on client work yourself?
          </h1>
          <p className="text-muted-foreground mx-auto mt-3 max-w-md text-base leading-relaxed">
            Some agency owners and admins run the team on Balo without consulting. You can change
            your mind later.
          </p>
        </div>

        <div className="mt-8 flex flex-col gap-3">
          {CHOICES.map((choice) => (
            <AnswerRow
              key={choice.answer}
              choice={choice}
              pending={selected === choice.answer && choice.answer === 'yes'}
              disabled={locked}
              onSelect={handleSelect}
            />
          ))}
        </div>

        <Button
          variant="ghost"
          onClick={onBack}
          disabled={locked}
          className="text-foreground/80 hover:text-foreground mt-6 h-11 self-center rounded-[10px] text-[15px] has-[>svg]:px-4"
        >
          <ArrowLeft />
          Back
        </Button>
      </div>
    );
  }
);
