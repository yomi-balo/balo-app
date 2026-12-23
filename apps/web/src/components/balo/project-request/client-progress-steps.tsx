import { Check } from 'lucide-react';
import { cn } from '@/lib/utils';
import { clientProgressFor, type ProgressStepView } from '@/lib/project-request/client-progress';
import type { ProjectRequestStatus } from '@/lib/project-request/resolve-request-lens';

type StepState = 'done' | 'current' | 'upcoming';

function stepState(index: number, at: number): StepState {
  if (index < at) return 'done';
  return index === at ? 'current' : 'upcoming';
}

function StepMarker({ state }: Readonly<{ state: StepState }>): React.JSX.Element {
  if (state === 'done') {
    return (
      <span className="bg-success-strong flex h-7 w-7 items-center justify-center rounded-full text-white">
        <Check className="h-4 w-4" strokeWidth={3} aria-hidden="true" />
        <span className="sr-only">Done</span>
      </span>
    );
  }
  if (state === 'current') {
    return (
      <span className="border-primary bg-background flex h-7 w-7 items-center justify-center rounded-full border-2">
        <span className="bg-primary h-3 w-3 rounded-full" />
      </span>
    );
  }
  return <span className="border-border bg-background h-7 w-7 rounded-full border-2" />;
}

interface ProgressStepsProps {
  steps: readonly ProgressStepView[];
  /** Index of the current step; `steps.length` means every step is done. */
  at: number;
  label: string;
}

/**
 * A plain, display-only stepper: done steps carry a check, the current step a filled dot and
 * `aria-current="step"`, upcoming steps an empty ring. Server-safe (no hooks), so the request-sent
 * screen reuses it.
 */
export function ProgressSteps({
  steps,
  at,
  label,
}: Readonly<ProgressStepsProps>): React.JSX.Element {
  return (
    <ol
      aria-label={label}
      className="grid"
      style={{ gridTemplateColumns: `repeat(${steps.length}, minmax(0, 1fr))` }}
    >
      {steps.map((step, index) => {
        const state = stepState(index, at);
        return (
          <li
            key={step.label}
            aria-current={state === 'current' ? 'step' : undefined}
            className="relative flex flex-col items-center gap-2 px-0.5 text-center sm:px-1"
          >
            {index > 0 && (
              <span
                aria-hidden="true"
                className={cn(
                  'absolute top-[13px] left-[calc(-50%+20px)] h-0.5 w-[calc(100%-40px)]',
                  index <= at ? 'bg-success-strong' : 'bg-border'
                )}
              />
            )}
            <StepMarker state={state} />
            <span
              className={cn(
                'text-xs leading-4 break-words sm:text-sm sm:leading-5',
                state === 'current' && 'font-semibold',
                state === 'upcoming' && 'text-muted-foreground'
              )}
            >
              {step.label}
              {step.hint && (
                <span className="text-muted-foreground block text-xs font-normal">{step.hint}</span>
              )}
            </span>
          </li>
        );
      })}
    </ol>
  );
}

interface ClientStatusStepperProps {
  status: ProjectRequestStatus;
  directExpertFirstName: string | null;
  hasLiveExpert: boolean;
}

/** The client lens's progress steps for a request, or nothing for a closed one. */
export function ClientStatusStepper({
  status,
  directExpertFirstName,
  hasLiveExpert,
}: Readonly<ClientStatusStepperProps>): React.JSX.Element | null {
  const progress = clientProgressFor(status, directExpertFirstName, hasLiveExpert);
  if (progress === null) return null;
  return <ProgressSteps label="Project progress" steps={progress.steps} at={progress.at} />;
}
