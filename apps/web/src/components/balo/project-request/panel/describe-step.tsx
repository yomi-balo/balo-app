'use client';

import { useCallback, useEffect, useId, useImperativeHandle, useRef, useState } from 'react';
import { ChevronLeft, Upload } from 'lucide-react';
import {
  MAX_PROJECT_DESCRIPTION_TEXT_LENGTH,
  type ProjectBriefFailureReason,
} from '@balo/shared/project-requests';
import { DrawerBody, DrawerFooter } from '@/components/flow';
import { BaloCard, baloCardClassName } from '@/components/balo/card/balo-card';
import { useDocumentUploads } from '@/components/balo/document-uploader/use-document-uploads';
import { Button } from '@/components/ui/button';
import { track, PROJECT_EVENTS } from '@/lib/analytics';
import type { ProjectDocumentRef } from '@/lib/project-request/actions/schemas';
import type { DescribeStarter } from '@/lib/project-request/describe-starters';
import { cn } from '@/lib/utils';
import { DESCRIBE_COPY, GENERATING_HEADINGS } from './constants';
import { DescribeAttachments } from './describe-attachments';
import type { FollowUpAnswer } from './describe-follow-up';
import { FollowUpQuestion } from './follow-up-question';
import { GenerationErrorBanner, type GenerationErrorBannerProps } from './generation-error-banner';
import type { ProjectBriefQuestion } from './use-project-brief-generation';
import { useDescribeStarters } from './use-describe-starters';
import { hasDraggedFiles } from './use-window-file-drop-guard';

/** The character count appears from here up. */
const COUNT_VISIBLE_FROM = 3600;

/** One placeholder tile per starter slot while the starters load, so the grid does not jump. */
const STARTER_PLACEHOLDER_KEYS = ['a', 'b', 'c', 'd'] as const;

type DescribeView = 'compose' | 'generating' | 'question';

function viewFor(isGenerating: boolean, question: ProjectBriefQuestion | null): DescribeView {
  if (isGenerating) return 'generating';
  return question === null ? 'compose' : 'question';
}

/** "Reading your documents" only when there are documents to read. */
function generatingHeading(headingIndex: 0 | 1 | 2, documentCount: number): string {
  if (headingIndex === 0 && documentCount === 0) return DESCRIBE_COPY.readingText;
  return GENERATING_HEADINGS[headingIndex];
}

/** What a drop on the panel hands its files to. */
export interface FileDropReceiver {
  addDroppedFiles: (files: File[]) => void;
}

export interface FileDropTarget {
  /** A file drag is over the target. */
  dragging: boolean;
  /** Filled by the step that takes files; empty, a drag over the target is ignored. */
  receiverRef: React.RefObject<FileDropReceiver | null>;
  reset: () => void;
  handlers: {
    onDragEnter: (event: React.DragEvent) => void;
    onDragOver: (event: React.DragEvent) => void;
    onDragLeave: (event: React.DragEvent) => void;
    onDrop: (event: React.DragEvent) => void;
  };
}

/** A file drag over an element: tracks it for the overlay and hands a drop to the receiver. */
export function useFileDropTarget(): FileDropTarget {
  const [dragging, setDragging] = useState(false);
  const receiverRef = useRef<FileDropReceiver>(null);
  // Enter and leave fire for every child crossed, so only the outermost pair closes the overlay.
  const depthRef = useRef(0);

  const reset = useCallback(() => {
    depthRef.current = 0;
    setDragging(false);
  }, []);
  const onDragEnter = useCallback((event: React.DragEvent) => {
    if (receiverRef.current === null || !hasDraggedFiles(event.dataTransfer)) return;
    depthRef.current += 1;
    setDragging(true);
  }, []);
  const onDragOver = useCallback((event: React.DragEvent) => {
    if (hasDraggedFiles(event.dataTransfer)) event.preventDefault();
  }, []);
  const onDragLeave = useCallback((event: React.DragEvent) => {
    if (!hasDraggedFiles(event.dataTransfer)) return;
    depthRef.current = Math.max(0, depthRef.current - 1);
    if (depthRef.current === 0) setDragging(false);
  }, []);
  const onDrop = useCallback(
    (event: React.DragEvent) => {
      if (!hasDraggedFiles(event.dataTransfer)) return;
      event.preventDefault();
      reset();
      receiverRef.current?.addDroppedFiles(Array.from(event.dataTransfer.files));
    },
    [reset]
  );

  return {
    dragging,
    receiverRef,
    reset,
    handlers: { onDragEnter, onDragOver, onDragLeave, onDrop },
  };
}

/** The failure banner, scrolled into view when it appears. */
function FailureBanner(
  props: Readonly<Omit<GenerationErrorBannerProps, 'variant'>>
): React.JSX.Element {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    ref.current?.scrollIntoView({ block: 'nearest' });
  }, []);
  return (
    <div ref={ref}>
      <GenerationErrorBanner {...props} variant="describe" />
    </div>
  );
}

export interface DescribeStepProps {
  /** The panel's drop target, which this step takes files from while its text box shows. */
  fileDrop: FileDropTarget;
  /** Shown above the heading — the new-request Undo. */
  notice?: React.ReactNode;
  /** Names the expert above the heading; only set while the request goes Direct to them. */
  quoteHeading?: string;
  describeText: string;
  onDescribeTextChange: (text: string) => void;
  documents: ProjectDocumentRef[];
  onDocumentsChange: (docs: ProjectDocumentRef[]) => void;
  onUploadingChange: (uploading: boolean) => void;
  uploading: boolean;
  /** Present means signed out: adding or dropping a file asks for sign-in instead. */
  onRequireAuth?: () => void;
  isGenerating: boolean;
  headingIndex: 0 | 1 | 2;
  isFailed: boolean;
  failureReason: ProjectBriefFailureReason | null;
  /** The start action's own message, when it refused to start. */
  startError?: string | null;
  pendingFollowUp: ProjectBriefQuestion | null;
  /** What was last sent to the question, restored when that draft failed. */
  submittedAnswer?: FollowUpAnswer | null;
  /** The answer later drafts still send; empty when there is none. */
  keptAnswer: string;
  onRemoveAnswer: () => void;
  onDraft: () => void;
  onAnswer: (answer: FollowUpAnswer) => void;
  onEditAnswer: () => void;
  /** `answer` is what stands on the question view, carried over to the form. */
  onUseForm: (answer?: string) => void;
  onRetry: () => void;
  /** True when a brief already matches what is on screen, so `review` is one click away. */
  canReturnToReview: boolean;
  onBackToReview: () => void;
}

/**
 * A client mount's single input step: a text box with files by button or drop, the wait state, and
 * the one follow-up question. Renders the drawer's body and footer.
 */
export function DescribeStep({
  fileDrop,
  notice,
  quoteHeading,
  describeText,
  onDescribeTextChange,
  documents,
  onDocumentsChange,
  onUploadingChange,
  uploading,
  onRequireAuth,
  isGenerating,
  headingIndex,
  isFailed,
  failureReason,
  startError,
  pendingFollowUp,
  submittedAnswer,
  keptAnswer,
  onRemoveAnswer,
  onDraft,
  onAnswer,
  onEditAnswer,
  onUseForm,
  onRetry,
  canReturnToReview,
  onBackToReview,
}: Readonly<DescribeStepProps>): React.JSX.Element {
  const view = viewFor(isGenerating, pendingFollowUp);
  const textId = useId();
  const textRef = useRef<HTMLTextAreaElement>(null);
  // Owned here, and the compose view is only ever hidden, so upload rows survive the other views.
  const uploads = useDocumentUploads({
    initialDocuments: documents,
    onDocumentsChange,
    onUploadingChange,
  });
  const { addFiles } = uploads;

  // Without scrolling, so a failure banner above the box stays on screen.
  useEffect(() => {
    if (view === 'compose') textRef.current?.focus({ preventScroll: true });
  }, [view]);

  const handleFilesDropped = useCallback(
    (files: File[]) => {
      if (onRequireAuth) {
        onRequireAuth();
        return;
      }
      if (files.length > 0) addFiles(files);
    },
    [addFiles, onRequireAuth]
  );
  const { dragging, receiverRef, reset: resetDrag } = fileDrop;
  useImperativeHandle(
    receiverRef,
    () => ({
      addDroppedFiles: (files: File[]) => {
        if (view === 'compose') handleFilesDropped(files);
      },
    }),
    [view, handleFilesDropped]
  );
  // A drag cut off by this step leaving must not be waiting when it comes back.
  useEffect(() => resetDrag, [resetDrag]);

  const handleTextChange = useCallback(
    (event: React.ChangeEvent<HTMLTextAreaElement>) => onDescribeTextChange(event.target.value),
    [onDescribeTextChange]
  );
  const { status: startersStatus, starters } = useDescribeStarters();
  // The DB text is stored trimmed, so the box gets the one trailing space the writer types after.
  const handleStarter = useCallback(
    (starter: DescribeStarter, index: number) => {
      track(PROJECT_EVENTS.STARTER_SELECTED, {
        starter_id: starter.id,
        position: (index + 1) as 1 | 2 | 3 | 4,
        is_pinned: starter.isPinned,
      });
      onDescribeTextChange(`${starter.text} `);
      textRef.current?.focus();
    },
    [onDescribeTextChange]
  );

  // Focus moves to the text box, as the row holding the button goes away.
  const handleRemoveAnswer = useCallback(() => {
    onRemoveAnswer();
    textRef.current?.focus();
  }, [onRemoveAnswer]);

  // Click handlers get an event, which must not pass for an answer.
  const handleUseForm = useCallback(() => onUseForm(), [onUseForm]);

  const hasSource = describeText.trim() !== '' || documents.length > 0;
  // The form has its own uploader, which would miss and then overwrite a file still in flight.
  const renderFailureBanner = (onWriteItMyself: () => void): React.ReactNode =>
    isFailed ? (
      <FailureBanner
        reason={failureReason ?? 'unknown'}
        startError={startError}
        onRetry={onRetry}
        onWriteItMyself={onWriteItMyself}
        writeItMyselfDisabled={uploading}
      />
    ) : null;

  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      {view === 'question' && pendingFollowUp !== null ? (
        <FollowUpQuestion
          key={pendingFollowUp.parseId}
          describeText={describeText}
          documentCount={documents.length}
          followUp={pendingFollowUp.followUp}
          initialAnswer={submittedAnswer ?? undefined}
          banner={renderFailureBanner}
          onEdit={onEditAnswer}
          onSubmit={onAnswer}
          onUseForm={onUseForm}
          isUploading={uploading}
        />
      ) : null}

      <DrawerBody className={cn(view === 'question' && 'hidden')}>
        {view === 'generating' && (
          <div className="flex flex-col items-center justify-center gap-4 px-6 py-14 text-center">
            <span
              className="border-muted border-t-primary h-11 w-11 animate-spin rounded-full border-4 motion-reduce:animate-none"
              aria-hidden="true"
            />
            <div className="space-y-1" aria-live="polite">
              <h2 className="text-foreground text-base font-semibold">
                {generatingHeading(headingIndex, documents.length)}
              </h2>
              <p className="text-muted-foreground text-sm">{DESCRIBE_COPY.generatingSubline}</p>
            </div>
          </div>
        )}

        <div className="space-y-8 p-6" hidden={view !== 'compose'}>
          {notice}
          <div className="space-y-3">
            {quoteHeading !== undefined && (
              <p className="text-primary text-sm font-semibold">{quoteHeading}</p>
            )}
            <h2 className="text-foreground text-2xl font-semibold tracking-[-0.01em]">
              <label htmlFor={textId}>{DESCRIBE_COPY.heading}</label>
            </h2>
            <p className="text-muted-foreground text-sm leading-relaxed">{DESCRIBE_COPY.intro}</p>
          </div>

          {view === 'compose' && renderFailureBanner(handleUseForm)}

          <div className="space-y-3">
            <BaloCard className="ph-no-capture focus-within:border-primary">
              <textarea
                ref={textRef}
                id={textId}
                value={describeText}
                onChange={handleTextChange}
                maxLength={MAX_PROJECT_DESCRIPTION_TEXT_LENGTH}
                placeholder={DESCRIBE_COPY.placeholder}
                className="text-foreground placeholder:text-muted-foreground h-48 w-full resize-none rounded-t-2xl bg-transparent px-5 pt-5 pb-2 text-sm leading-relaxed outline-none"
              />
              {describeText.length >= COUNT_VISIBLE_FROM && (
                <p
                  aria-live="polite"
                  className="text-muted-foreground px-5 text-right font-mono text-xs tabular-nums"
                >
                  {describeText.length} / {MAX_PROJECT_DESCRIPTION_TEXT_LENGTH}
                </p>
              )}
              <DescribeAttachments uploads={uploads} onRequireAuth={onRequireAuth}>
                <Button
                  type="button"
                  onClick={onDraft}
                  disabled={!hasSource || uploading}
                  className="ml-auto min-h-11 rounded-[11px] px-6 font-semibold"
                >
                  {DESCRIBE_COPY.draft}
                </Button>
              </DescribeAttachments>
            </BaloCard>
            {keptAnswer !== '' && (
              <BaloCard className="ph-no-capture flex items-center justify-between gap-4 rounded-[10px] py-2 pr-2 pl-5">
                <p className="text-foreground min-w-0 text-sm break-words whitespace-pre-line">
                  <span className="text-muted-foreground">{DESCRIBE_COPY.yourAnswer}: </span>
                  {keptAnswer}
                </p>
                <Button
                  type="button"
                  variant="ghost"
                  onClick={handleRemoveAnswer}
                  aria-label={DESCRIBE_COPY.removeAnswerLabel}
                  className="min-h-11 shrink-0"
                >
                  {DESCRIBE_COPY.removeAnswer}
                </Button>
              </BaloCard>
            )}
            <p className="text-muted-foreground text-xs leading-relaxed">
              {DESCRIBE_COPY.dragHint}
            </p>
          </div>

          {describeText === '' && (
            <div className="space-y-3">
              <h3 className="text-foreground text-sm font-medium">
                {DESCRIBE_COPY.startersHeading}
              </h3>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                {startersStatus === 'loading'
                  ? STARTER_PLACEHOLDER_KEYS.map((key) => (
                      <div
                        key={key}
                        aria-hidden="true"
                        className="bg-muted min-h-12 rounded-[10px] motion-safe:animate-pulse"
                      />
                    ))
                  : starters.map((starter, index) => (
                      <button
                        key={starter.id}
                        type="button"
                        onClick={() => handleStarter(starter, index)}
                        className={cn(
                          baloCardClassName(),
                          'hover:border-primary/40 focus-visible:ring-ring min-h-12 rounded-[10px] px-4 py-3 text-left text-sm font-medium transition-colors focus-visible:ring-2 focus-visible:outline-none'
                        )}
                      >
                        {starter.label}
                      </button>
                    ))}
              </div>
            </div>
          )}
        </div>
      </DrawerBody>

      {view !== 'question' && (
        <DrawerFooter>
          {canReturnToReview ? (
            <Button
              type="button"
              variant="outline"
              onClick={onBackToReview}
              disabled={isGenerating || uploading}
              className="min-h-11"
            >
              <ChevronLeft aria-hidden="true" /> {DESCRIBE_COPY.backToReview}
            </Button>
          ) : (
            <span className="text-muted-foreground text-sm">{DESCRIBE_COPY.footerNote}</span>
          )}
          <Button
            type="button"
            variant="link"
            onClick={handleUseForm}
            disabled={uploading}
            className="min-h-11 px-2"
          >
            {DESCRIBE_COPY.useForm}
          </Button>
        </DrawerFooter>
      )}

      {dragging && view === 'compose' && (
        <div className="bg-background/95 pointer-events-none absolute inset-0 z-10 p-4">
          <div className="border-primary bg-primary/[0.06] flex h-full flex-col items-center justify-center gap-3 rounded-2xl border-2 border-dashed p-8 text-center">
            <Upload className="text-primary h-10 w-10" strokeWidth={1.5} aria-hidden="true" />
            <p className="text-foreground text-2xl font-semibold">{DESCRIBE_COPY.overlayTitle}</p>
            <p className="text-muted-foreground max-w-xs text-sm">{DESCRIBE_COPY.dropLimits}</p>
          </div>
        </div>
      )}
    </div>
  );
}
