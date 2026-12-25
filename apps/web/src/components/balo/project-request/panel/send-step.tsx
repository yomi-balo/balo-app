'use client';

import { PROJECT_BRIEF_FACT_LABELS } from '@balo/shared/project-requests';
import { BaloCard } from '@/components/balo/card/balo-card';
import { RichTextViewer } from '@/components/balo/rich-text-editor';
import type { DocumentSharing } from '@/components/balo/document-uploader/document-share-controls';
import { formatBudgetRange } from '@/lib/utils/currency';
import { AssumedBadge } from '../assumed-badge';
import {
  factBasis,
  factValueLabel,
  formatDeadlineDate,
  visibleFactKeys,
  type BriefRefineDraft,
} from './brief-refine';
import { SEND_COPY, type SendRecipient } from './constants';
import { DocumentsBlock } from './review-summary';
import type { ProjectDraft } from './use-project-draft';

interface SendStepProps {
  draft: ProjectDraft;
  refine: BriefRefineDraft;
  recordsVisible: boolean;
  /** Who the request goes to; a direct one never reads as Balo's. */
  recipient: SendRecipient;
  tagNameMap: Record<string, string>;
  productNameMap: Record<string, string>;
  /** Back to `refine` with the deadline row open. */
  onChangeDeadline: () => void;
  /** To the hand-written form, to change the files. */
  onEditBrief: () => void;
  /** The blocker's own "Edit brief": the hand-written form, at the field at fault. */
  onFixBlocker: () => void;
  documentSharing?: DocumentSharing;
  /** Why the request can't be sent, or `null`. */
  blocker: string | null;
  unavailableNotice?: React.ReactNode;
  uploading: boolean;
  error: string | null;
}

interface BriefRow {
  key: string;
  label: string;
  value: string;
  assumed: boolean;
}

/** The facts that have a value, in display order, then the budget when one was given. */
function briefRows(
  draft: ProjectDraft,
  refine: BriefRefineDraft,
  recordsVisible: boolean
): BriefRow[] {
  const rows: BriefRow[] = [];
  for (const key of visibleFactKeys(recordsVisible)) {
    const value = factValueLabel(refine, key, draft.timeline);
    if (value === null) continue;
    rows.push({
      key,
      label: PROJECT_BRIEF_FACT_LABELS[key],
      value,
      assumed: factBasis(refine.facts, key) === 'assumed',
    });
  }
  const budget = formatBudgetRange(draft.budgetMinCents, draft.budgetMaxCents, 'aud');
  if (budget !== null) rows.push({ key: 'budget', label: 'Budget', value: budget, assumed: false });
  return rows;
}

/** "We read 'new financial year' as 1 July 2027", only while that reading is still a guess. */
function deadlineNoteFor(refine: BriefRefineDraft): string | null {
  const reading = refine.deadline;
  if (reading?.quote == null || reading.date === null) return null;
  if (factBasis(refine.facts, 'deadline') !== 'assumed') return null;
  return SEND_COPY.deadlineNote(reading.quote, formatDeadlineDate(reading.date));
}

function Chips({
  ids,
  nameMap,
}: Readonly<{ ids: readonly string[]; nameMap: Record<string, string> }>): React.JSX.Element {
  return (
    <>
      {ids.map((id) => (
        <span
          key={id}
          className="border-primary/40 bg-primary/5 text-primary inline-flex min-w-0 items-center rounded-lg border px-3 py-1.5 text-[13px] font-medium break-words"
        >
          {nameMap[id] ?? id}
        </span>
      ))}
    </>
  );
}

/**
 * The `send` step: the brief read-only, exactly as the recipient will read it. A fact the client
 * never confirmed keeps its Assumed tag — sending does not confirm it. Submitting is the panel
 * footer's job, through the same action and blockers as the old review step.
 */
export function SendStep({
  draft,
  refine,
  recordsVisible,
  recipient,
  tagNameMap,
  productNameMap,
  onChangeDeadline,
  onEditBrief,
  onFixBlocker,
  documentSharing,
  blocker,
  unavailableNotice,
  uploading,
  error,
}: Readonly<SendStepProps>): React.JSX.Element {
  const rows = briefRows(draft, refine, recordsVisible);
  const deadlineNote = deadlineNoteFor(refine);
  const hasChips = draft.tagIds.length > 0 || draft.productIds.length > 0;
  return (
    <div className="space-y-4 p-6">
      <div className="space-y-2">
        <h1 className="text-foreground text-xl font-semibold tracking-[-0.01em]">
          {SEND_COPY.heading(recipient)}
        </h1>
        <p className="text-muted-foreground text-sm leading-relaxed">
          {SEND_COPY.subline(recipient)}
        </p>
      </div>

      <BaloCard as="article" className="space-y-5 p-5">
        <h2 className="text-foreground text-lg font-semibold break-words">
          {draft.title.trim() || 'Untitled'}
        </h2>
        <RichTextViewer value={draft.descriptionHtml} />
        {rows.length > 0 && (
          <dl className="divide-border divide-y">
            {rows.map((row) => (
              <div
                key={row.key}
                className="grid grid-cols-[minmax(0,6.5rem)_minmax(0,1fr)] gap-x-3 py-2.5 text-sm sm:grid-cols-[9rem_minmax(0,1fr)]"
              >
                <dt className="text-muted-foreground">{row.label}</dt>
                <dd className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                  <span className="text-foreground min-w-0 font-medium break-words">
                    {row.value}
                  </span>
                  {row.assumed && <AssumedBadge />}
                </dd>
              </div>
            ))}
          </dl>
        )}
        {hasChips && (
          <div className="flex flex-wrap gap-2">
            <Chips ids={draft.tagIds} nameMap={tagNameMap} />
            <Chips ids={draft.productIds} nameMap={productNameMap} />
          </div>
        )}
      </BaloCard>

      {deadlineNote !== null && (
        <div className="border-warning/40 bg-warning/10 flex flex-wrap items-center justify-between gap-x-4 gap-y-1 rounded-lg border py-1 pr-2 pl-4">
          <p className="min-w-0 flex-1 basis-56 text-sm">{deadlineNote}</p>
          <button
            type="button"
            onClick={onChangeDeadline}
            aria-label="Change deadline"
            className="text-primary hover:text-primary/80 focus-visible:ring-ring min-h-11 rounded-md px-3 text-sm font-semibold focus-visible:ring-2 focus-visible:outline-none"
          >
            Change
          </button>
        </div>
      )}

      <DocumentsBlock draft={draft} documentSharing={documentSharing} onEdit={onEditBrief} />

      {blocker !== null && (
        <p role="alert" className="text-destructive text-sm">
          {blocker}{' '}
          <button
            type="button"
            onClick={onFixBlocker}
            className="text-primary hover:text-primary/80 focus-visible:ring-ring rounded-sm font-semibold underline-offset-2 hover:underline focus-visible:ring-2 focus-visible:outline-none"
          >
            {SEND_COPY.editBrief}
          </button>
        </p>
      )}
      {unavailableNotice}

      <section className="space-y-2">
        <h2 className="text-foreground text-base font-semibold">{SEND_COPY.nextHeading}</h2>
        <ol className="text-muted-foreground list-decimal space-y-1.5 pl-5 text-sm leading-relaxed">
          {SEND_COPY.nextSteps(recipient).map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ol>
      </section>

      {uploading && <p className="text-muted-foreground text-sm">Finishing uploads…</p>}
      {error && (
        <p role="alert" className="text-destructive text-sm">
          {error}
        </p>
      )}
    </div>
  );
}
