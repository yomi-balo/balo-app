'use client';

import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { Check } from 'lucide-react';
import {
  MAX_FOLLOW_UP_FREE_TEXT_LENGTH,
  PROJECT_BRIEF_FALLBACK_FOLLOW_UP_QUESTION,
  type ProjectBriefFollowUp,
} from '@balo/shared/project-requests';
import { DrawerBody, DrawerFooter } from '@/components/flow';
import { BaloCard, baloCardClassName } from '@/components/balo/card/balo-card';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { DESCRIBE_COPY } from './constants';
import {
  canSubmitFollowUp,
  composeFollowUpAnswer,
  FOLLOW_UP_SOMETHING_ELSE,
  type FollowUpAnswer,
} from './describe-follow-up';

interface OptionProps {
  type: 'checkbox' | 'radio';
  name: string;
  option: string;
  checked: boolean;
  onToggle: (option: string) => void;
}

/** One answer option: a toggle button when several can apply, a radio when only one can. */
function Option({
  type,
  name,
  option,
  checked,
  onToggle,
}: Readonly<OptionProps>): React.JSX.Element {
  const handleToggle = useCallback(() => onToggle(option), [onToggle, option]);
  const className = cn(
    baloCardClassName(),
    'flex min-h-12 cursor-pointer items-center justify-between gap-2 rounded-[10px] px-4 py-3 text-left text-sm font-medium transition-colors',
    checked && 'border-primary bg-primary/[0.06]'
  );
  const mark = checked && <Check className="text-primary h-4 w-4 shrink-0" aria-hidden="true" />;

  if (type === 'checkbox') {
    return (
      <button
        type="button"
        aria-pressed={checked}
        onClick={handleToggle}
        className={cn(
          className,
          'focus-visible:ring-ring focus-visible:ring-2 focus-visible:outline-none'
        )}
      >
        {option}
        {mark}
      </button>
    );
  }
  return (
    <label
      className={cn(
        className,
        'has-[input:focus-visible]:ring-ring has-[input:focus-visible]:ring-2'
      )}
    >
      <input
        type="radio"
        name={name}
        checked={checked}
        onChange={handleToggle}
        className="sr-only"
      />
      {option}
      {mark}
    </label>
  );
}

/** What the client gave the first draft, in one line. */
function sourceSummary(describeText: string, documentCount: number): string {
  const text = describeText.trim();
  if (text !== '') return text;
  return documentCount === 1 ? '1 file' : `${documentCount} files`;
}

export interface FollowUpQuestionProps {
  describeText: string;
  documentCount: number;
  /** `null` asks the fallback question, with no options. */
  followUp: ProjectBriefFollowUp | null;
  onEdit: () => void;
  onSubmit: (answer: FollowUpAnswer) => void;
  /** Gets the answer as it stands, empty when there is none. */
  onUseForm: (answer: string) => void;
  /** A file is still uploading, so the form is not yet on offer. */
  isUploading?: boolean;
  /** What the fields start with: the answer whose draft failed. */
  initialAnswer?: FollowUpAnswer;
  /** Shown above everything else — that draft's failure. Its way to the form is passed in. */
  banner?: (onUseForm: () => void) => React.ReactNode;
}

/** The one follow-up question, shown in place of the text box. Renders the body and footer. */
export function FollowUpQuestion({
  describeText,
  documentCount,
  followUp,
  onEdit,
  onSubmit,
  onUseForm,
  isUploading,
  initialAnswer,
  banner,
}: Readonly<FollowUpQuestionProps>): React.JSX.Element {
  const [selected, setSelected] = useState<string[]>(initialAnswer?.selected ?? []);
  const [text, setText] = useState(initialAnswer?.text ?? '');
  const questionId = useId();
  const freeTextId = useId();
  const headingRef = useRef<HTMLHeadingElement>(null);
  // The question replaces the spinner, so focus moves to it to be announced — without scrolling,
  // so a failure banner above it stays on screen.
  useEffect(() => {
    headingRef.current?.focus({ preventScroll: true });
  }, []);

  const allowMultiple = followUp?.allowMultiple === true;
  const options = followUp === null ? [] : [...followUp.options, FOLLOW_UP_SOMETHING_ELSE];
  const answer: FollowUpAnswer = { selected, text };

  const handleToggle = useCallback(
    (option: string) => {
      setSelected((current) => {
        if (!allowMultiple) return [option];
        return current.includes(option)
          ? current.filter((entry) => entry !== option)
          : [...current, option];
      });
    },
    [allowMultiple]
  );
  // "Something else" alone is a prompt to type, not part of an answer.
  const handleUseForm = useCallback(
    () =>
      onUseForm(
        composeFollowUpAnswer({
          selected: selected.filter((option) => option !== FOLLOW_UP_SOMETHING_ELSE),
          text,
        })
      ),
    [onUseForm, selected, text]
  );
  const handleTextChange = useCallback(
    (event: React.ChangeEvent<HTMLTextAreaElement>) => setText(event.target.value),
    []
  );

  return (
    <>
      <DrawerBody>
        <div className="space-y-8 p-6">
          {banner?.(handleUseForm)}
          <BaloCard className="ph-no-capture flex items-center justify-between gap-4 rounded-[10px] py-2 pr-2 pl-5">
            <p className="text-foreground min-w-0 truncate text-sm">
              {sourceSummary(describeText, documentCount)}
            </p>
            <Button type="button" variant="ghost" onClick={onEdit} className="min-h-11">
              {DESCRIBE_COPY.edit}
            </Button>
          </BaloCard>

          <div className="space-y-2">
            <h2
              ref={headingRef}
              tabIndex={-1}
              className="text-foreground text-2xl font-semibold tracking-[-0.01em] outline-none"
            >
              {DESCRIBE_COPY.questionHeading}
            </h2>
            <p className="text-muted-foreground text-sm">{DESCRIBE_COPY.questionIntro}</p>
          </div>

          <fieldset
            aria-labelledby={questionId}
            role={followUp !== null && !allowMultiple ? 'radiogroup' : undefined}
            className="ph-no-capture space-y-3"
          >
            <div className="space-y-1">
              <h3 id={questionId} className="text-foreground text-lg font-semibold">
                {followUp?.question ?? PROJECT_BRIEF_FALLBACK_FOLLOW_UP_QUESTION}
              </h3>
              {followUp !== null && (
                <p className="text-muted-foreground text-sm">
                  {allowMultiple ? DESCRIBE_COPY.chooseMany : DESCRIBE_COPY.chooseOne}
                </p>
              )}
            </div>
            {options.length > 0 && (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                {options.map((option) => (
                  <Option
                    key={option}
                    type={allowMultiple ? 'checkbox' : 'radio'}
                    name={questionId}
                    option={option}
                    checked={selected.includes(option)}
                    onToggle={handleToggle}
                  />
                ))}
              </div>
            )}
          </fieldset>

          <div className="ph-no-capture space-y-3">
            {followUp !== null && (
              <label htmlFor={freeTextId} className="text-foreground block text-lg font-semibold">
                {DESCRIBE_COPY.freeTextLabel}
              </label>
            )}
            <textarea
              id={freeTextId}
              aria-labelledby={followUp === null ? questionId : undefined}
              value={text}
              onChange={handleTextChange}
              maxLength={MAX_FOLLOW_UP_FREE_TEXT_LENGTH}
              placeholder={DESCRIBE_COPY.freeTextPlaceholder}
              className="border-border text-foreground placeholder:text-muted-foreground focus-visible:ring-ring h-28 w-full resize-none rounded-2xl border bg-transparent px-5 py-4 text-sm focus-visible:ring-2 focus-visible:outline-none"
            />
          </div>
        </div>
      </DrawerBody>
      <DrawerFooter>
        <Button
          type="button"
          variant="link"
          onClick={handleUseForm}
          disabled={isUploading}
          className="min-h-11 px-2"
        >
          {DESCRIBE_COPY.useForm}
        </Button>
        <Button
          type="button"
          onClick={() => onSubmit(answer)}
          disabled={!canSubmitFollowUp(answer)}
          className="min-h-11 rounded-[11px] px-6 font-semibold"
        >
          {DESCRIBE_COPY.draft}
        </Button>
      </DrawerFooter>
    </>
  );
}
