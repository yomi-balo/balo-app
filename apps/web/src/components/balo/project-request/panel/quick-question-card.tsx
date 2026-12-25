'use client';

import { useEffect, useRef } from 'react';
import type { QuickQuestionFactKey } from '@balo/shared/project-requests';
import { BaloCard } from '@/components/balo/card/balo-card';
import type { FactOption } from './brief-refine';
import { REFINE_COPY } from './constants';
import { OptionButtons } from './fact-row';

interface QuickQuestionCardProps {
  /** The question on screen, or `null` when none is left. */
  question: QuickQuestionFactKey | null;
  /** True once a question was asked and none is left: shows the closing card. */
  done: boolean;
  options: readonly FactOption[];
  onAnswer: (value: string) => void;
  onSkip: () => void;
}

/**
 * One quick question at a time, above the brief. A polite live region, so the next question (or
 * the closing line) is announced when it replaces the last. Nothing renders when no question was
 * ever queued.
 */
export function QuickQuestionCard({
  question,
  done,
  options,
  onAnswer,
  onSkip,
}: Readonly<QuickQuestionCardProps>): React.JSX.Element | null {
  const headingRef = useRef<HTMLHeadingElement>(null);
  const arrived = useRef(false);
  // After an answer or a skip the clicked button is gone: land on the next question's heading, or
  // the closing line, instead of dropping focus to the page. Not on first arrival.
  useEffect(() => {
    if (arrived.current) headingRef.current?.focus();
    arrived.current = true;
  }, [question, done]);

  // The live region is mounted before any question appears, so a change inside it is announced.
  return (
    <div aria-live="polite">
      {question === null && !done ? null : (
        <BaloCard as="section" emphasis="highlight" className="bg-primary/[0.04] space-y-4 p-5">
          <CardBody
            question={question}
            options={options}
            onAnswer={onAnswer}
            onSkip={onSkip}
            headingRef={headingRef}
          />
        </BaloCard>
      )}
    </div>
  );
}

function CardBody({
  question,
  options,
  onAnswer,
  onSkip,
  headingRef,
}: Readonly<{
  question: QuickQuestionFactKey | null;
  options: readonly FactOption[];
  onAnswer: (value: string) => void;
  onSkip: () => void;
  headingRef: React.Ref<HTMLHeadingElement>;
}>): React.JSX.Element {
  return (
    <>
      {question === null ? (
        <div>
          <h2
            ref={headingRef}
            tabIndex={-1}
            className="text-foreground text-base font-semibold focus:outline-none"
          >
            {REFINE_COPY.doneHeading}
          </h2>
          <p className="text-muted-foreground mt-1 text-sm">{REFINE_COPY.doneBody}</p>
        </div>
      ) : (
        <>
          <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1">
            <div className="min-w-0 flex-1 space-y-1">
              <span className="text-muted-foreground text-xs">{REFINE_COPY.questionEyebrow}</span>
              <h2
                ref={headingRef}
                tabIndex={-1}
                className="text-foreground text-base font-semibold focus:outline-none"
              >
                {REFINE_COPY.questions[question]}
              </h2>
            </div>
            <button
              type="button"
              onClick={onSkip}
              className="text-primary hover:text-primary/80 focus-visible:ring-ring min-h-11 rounded-md px-2 text-sm font-semibold focus-visible:ring-2 focus-visible:outline-none"
            >
              {REFINE_COPY.skip}
            </button>
          </div>
          <OptionButtons
            key={question}
            options={options}
            selectedValue={null}
            onPick={onAnswer}
            onCustom={question === 'deadline' ? onAnswer : undefined}
          />
        </>
      )}
    </>
  );
}
