'use client';

import { useState } from 'react';
import { Pencil, X } from 'lucide-react';
import {
  PROJECT_BRIEF_FACT_LABELS,
  type ProjectBriefChoiceFactKey,
  type ProjectBriefFactKey,
  type QuickQuestionFactKey,
} from '@balo/shared/project-requests';
import { BaloCard } from '@/components/balo/card/balo-card';
import { RichTextViewer } from '@/components/balo/rich-text-editor';
import { TaxonomyMultiSelect } from '@/components/balo/taxonomy-multi-select';
import type { DocumentSharing } from '@/components/balo/document-uploader/document-share-controls';
import { InputFloating } from '@/components/enhanced/input-floating';
import type { ProjectRequestTaxonomies } from '@/lib/project-request/load-project-taxonomy';
import { formatBudgetRange } from '@/lib/utils/currency';
import {
  factBasis,
  factOptions,
  factValue,
  factValueLabel,
  visibleFactKeys,
  type BriefRefineDraft,
} from './brief-refine';
import { REFINE_COPY } from './constants';
import { FactRow, OptionButtons } from './fact-row';
import { QuickQuestionCard } from './quick-question-card';
import { DocumentsBlock, RecipientBlock, UnmatchedLabelsNote } from './review-summary';
import type { ProjectDraft } from './use-project-draft';
import type { ArrivalRow } from './use-brief-refine';

type OpenRow = ProjectBriefFactKey | 'budget' | 'work' | null;

/** The tag and product pickers, as the hand-written form wires them. */
export interface RefineTaxonomyPickers {
  taxonomies: ProjectRequestTaxonomies;
  tagIdSet: ReadonlySet<string>;
  productIdSet: ReadonlySet<string>;
  tagNameMap: Record<string, string>;
  productNameMap: Record<string, string>;
  onToggleTag: (id: string) => void;
  onToggleProduct: (id: string) => void;
  onClearTags: () => void;
  onClearProducts: () => void;
  tagsLoading: boolean;
  tagsError: boolean;
  productsLoading: boolean;
  productsError: boolean;
  onRetry: () => void;
}

interface RefineBudget {
  budgetDollarsValue: (cents: number | null) => string;
  onBudgetChange: (key: 'budgetMinCents' | 'budgetMaxCents', raw: string) => void;
  rangeInvalid: boolean;
}

interface RefineStepProps {
  draft: ProjectDraft;
  refine: BriefRefineDraft;
  recordsVisible: boolean;
  question: QuickQuestionFactKey | null;
  questionsDone: boolean;
  onPickFact: (key: ProjectBriefChoiceFactKey, value: string) => void;
  onSetDeadline: (text: string) => void;
  onAnswerQuestion: (value: string) => void;
  onSkipQuestion: () => void;
  /** A row to open on arrival: Send's "Change" on the deadline note. */
  initialOpenFact: ArrivalRow | null;
  /** Title and description, plus everything else on the hand-written form. */
  onEditBrief: () => void;
  aiBanner: React.ReactNode;
  /** The failed-regenerate banner, when there is one. */
  generationError: React.ReactNode;
  isGenerating: boolean;
  pickers: RefineTaxonomyPickers;
  unmatchedTagLabels: readonly string[];
  unmatchedProductLabels: readonly string[];
  budget: RefineBudget;
  documentSharing?: DocumentSharing;
  expertName?: string;
  expertInitials?: string;
  expertAvatarKey?: string | null;
  unavailableNotice?: React.ReactNode;
  uploading: boolean;
  error: string | null;
}

function SkeletonBar({ className }: Readonly<{ className: string }>): React.JSX.Element {
  return <div className={`bg-muted animate-pulse rounded ${className}`} aria-hidden="true" />;
}

function toggled(current: OpenRow, key: Exclude<OpenRow, null>): OpenRow {
  return current === key ? null : key;
}

function FactsList({
  refine,
  recordsVisible,
  timeline,
  open,
  onToggle,
  onPickFact,
  onSetDeadline,
}: Readonly<{
  refine: BriefRefineDraft;
  recordsVisible: boolean;
  timeline: string | null;
  open: OpenRow;
  onToggle: (key: Exclude<OpenRow, null>) => void;
  onPickFact: RefineStepProps['onPickFact'];
  onSetDeadline: (text: string) => void;
}>): React.JSX.Element {
  return (
    <>
      {visibleFactKeys(recordsVisible).map((key) => {
        const options = factOptions(key, refine.deadline);
        const isDeadline = key === 'deadline';
        const selected = isDeadline ? timeline : factValue(refine.facts, key);
        const hasValue = isDeadline ? timeline !== null : selected !== null;
        return (
          <FactRow
            key={key}
            label={PROJECT_BRIEF_FACT_LABELS[key]}
            valueLabel={factValueLabel(refine, key, timeline)}
            assumed={hasValue && factBasis(refine.facts, key) === 'assumed'}
            open={open === key}
            onToggle={() => onToggle(key)}
          >
            <OptionButtons
              options={options}
              selectedValue={selected}
              onPick={(value) => {
                if (key === 'deadline') onSetDeadline(value);
                else onPickFact(key, value);
              }}
              onCustom={isDeadline ? onSetDeadline : undefined}
              customInitial={timeline ?? ''}
            />
          </FactRow>
        );
      })}
    </>
  );
}

function BudgetRow({
  draft,
  budget,
  open,
  onToggle,
}: Readonly<{
  draft: ProjectDraft;
  budget: RefineBudget;
  open: boolean;
  onToggle: () => void;
}>): React.JSX.Element {
  const { budgetMinCents, budgetMaxCents } = draft;
  return (
    <FactRow
      label={REFINE_COPY.budgetLabel}
      valueLabel={formatBudgetRange(budgetMinCents, budgetMaxCents, 'aud')}
      assumed={false}
      open={open}
      onToggle={onToggle}
    >
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <InputFloating
          label={REFINE_COPY.budgetMin}
          inputMode="numeric"
          value={budget.budgetDollarsValue(budgetMinCents)}
          onChange={(event) => budget.onBudgetChange('budgetMinCents', event.target.value)}
          aria-invalid={budget.rangeInvalid}
        />
        <InputFloating
          label={REFINE_COPY.budgetMax}
          inputMode="numeric"
          value={budget.budgetDollarsValue(budgetMaxCents)}
          onChange={(event) => budget.onBudgetChange('budgetMaxCents', event.target.value)}
          aria-invalid={budget.rangeInvalid}
        />
      </div>
      {budget.rangeInvalid && (
        <p role="alert" className="text-destructive mt-2 text-xs">
          Max budget must be at least the minimum.
        </p>
      )}
    </FactRow>
  );
}

function WorkChip({
  name,
  onRemove,
}: Readonly<{ name: string; onRemove: () => void }>): React.JSX.Element {
  return (
    <button
      type="button"
      aria-label={`Remove ${name}`}
      onClick={onRemove}
      className="border-primary/40 bg-primary/5 text-primary focus-visible:ring-ring inline-flex min-h-11 min-w-0 items-center gap-1.5 rounded-lg border px-3 text-[13px] font-medium focus-visible:ring-2 focus-visible:outline-none"
    >
      <span className="min-w-0 break-words">{name}</span>
      <X className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
    </button>
  );
}

const WORK_PICKERS_ID = 'refine-work-pickers';

function WorkPickers({ pickers }: Readonly<{ pickers: RefineTaxonomyPickers }>): React.JSX.Element {
  const { taxonomies } = pickers;
  return (
    <div id={WORK_PICKERS_ID} className="space-y-4">
      <TaxonomyMultiSelect
        taxonomy={taxonomies.tags}
        selectedIds={pickers.tagIdSet}
        nameMap={pickers.tagNameMap}
        onToggle={pickers.onToggleTag}
        onClear={pickers.onClearTags}
        loading={pickers.tagsLoading}
        error={pickers.tagsError}
        onRetry={pickers.onRetry}
        inSheet
        fieldId="refine-tags"
        searchPlaceholder="Filter project types…"
        emptyCopy="Project types couldn't load right now."
        errorCopy="Couldn't load project types. You can still send your request."
        noMatchNoun="project types"
      />
      <TaxonomyMultiSelect
        taxonomy={taxonomies.products}
        selectedIds={pickers.productIdSet}
        nameMap={pickers.productNameMap}
        onToggle={pickers.onToggleProduct}
        onClear={pickers.onClearProducts}
        loading={pickers.productsLoading}
        error={pickers.productsError}
        onRetry={pickers.onRetry}
        inSheet
        fieldId="refine-products"
        searchPlaceholder="Filter products…"
        emptyCopy="Products couldn't load right now."
        errorCopy="Couldn't load products. You can still send your request."
        noMatchNoun="products"
      />
    </div>
  );
}

function WorkSection({
  draft,
  pickers,
  unmatchedTagLabels,
  unmatchedProductLabels,
  adding,
  onToggleAdding,
}: Readonly<{
  draft: ProjectDraft;
  pickers: RefineTaxonomyPickers;
  unmatchedTagLabels: readonly string[];
  unmatchedProductLabels: readonly string[];
  adding: boolean;
  onToggleAdding: () => void;
}>): React.JSX.Element {
  const unmatched = [...unmatchedTagLabels, ...unmatchedProductLabels];
  const hasChips = draft.tagIds.length > 0 || draft.productIds.length > 0;
  return (
    <div className="space-y-2.5">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <h3 className="text-foreground text-sm font-semibold">{REFINE_COPY.workHeading}</h3>
        <span className="text-muted-foreground text-xs">{REFINE_COPY.workSuggested}</span>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {draft.tagIds.map((id) => (
          <WorkChip
            key={id}
            name={pickers.tagNameMap[id] ?? id}
            onRemove={() => pickers.onToggleTag(id)}
          />
        ))}
        {draft.productIds.map((id) => (
          <WorkChip
            key={id}
            name={pickers.productNameMap[id] ?? id}
            onRemove={() => pickers.onToggleProduct(id)}
          />
        ))}
        {!hasChips && <span className="text-muted-foreground text-sm">{REFINE_COPY.workNone}</span>}
        <button
          type="button"
          aria-expanded={adding}
          aria-controls={WORK_PICKERS_ID}
          aria-label={adding ? REFINE_COPY.closeWork : REFINE_COPY.addWork}
          onClick={onToggleAdding}
          className="text-primary hover:text-primary/80 focus-visible:ring-ring min-h-11 rounded-md px-2 text-sm font-semibold focus-visible:ring-2 focus-visible:outline-none"
        >
          {adding ? REFINE_COPY.close : REFINE_COPY.add}
        </button>
      </div>
      {unmatched.length > 0 && <UnmatchedLabelsNote labels={unmatched} />}
      {adding && <WorkPickers pickers={pickers} />}
    </div>
  );
}

function DescriptionBody({
  descriptionHtml,
  isGenerating,
}: Readonly<{ descriptionHtml: string; isGenerating: boolean }>): React.JSX.Element {
  if (!isGenerating) return <RichTextViewer value={descriptionHtml} />;
  return (
    <div className="space-y-2">
      <SkeletonBar className="h-3.5 w-full" />
      <SkeletonBar className="h-3.5 w-full" />
      <SkeletonBar className="h-3.5 w-2/3" />
    </div>
  );
}

/**
 * The `refine` step of a client's own AI draft: the brief as an editable card — the facts with
 * their Assumed tags, the budget, the type of work and products — under up to two quick
 * questions. Every answer is saved as it is given and never runs the AI again. What the old
 * review step carried stays: the files, who it goes to, Regenerate, the unmatched-label note,
 * the expert-unavailable notice and the generation error.
 */
export function RefineStep({
  draft,
  refine,
  recordsVisible,
  question,
  questionsDone,
  onPickFact,
  onSetDeadline,
  onAnswerQuestion,
  onSkipQuestion,
  initialOpenFact,
  onEditBrief,
  aiBanner,
  generationError,
  isGenerating,
  pickers,
  unmatchedTagLabels,
  unmatchedProductLabels,
  budget,
  documentSharing,
  expertName,
  expertInitials,
  expertAvatarKey,
  unavailableNotice,
  uploading,
  error,
}: Readonly<RefineStepProps>): React.JSX.Element {
  const [open, setOpen] = useState<OpenRow>(initialOpenFact);
  const toggle = (key: Exclude<OpenRow, null>): void => setOpen((current) => toggled(current, key));
  const answerOptions = question === null ? [] : factOptions(question, refine.deadline);
  return (
    <div className="space-y-4 p-6">
      <div className="space-y-2">
        <h1 className="text-foreground text-xl font-semibold tracking-[-0.01em]">
          {REFINE_COPY.heading}
        </h1>
        <p className="text-muted-foreground text-sm leading-relaxed">{REFINE_COPY.subline}</p>
      </div>

      {aiBanner}
      {generationError}

      <QuickQuestionCard
        question={question}
        done={questionsDone}
        options={answerOptions}
        onAnswer={onAnswerQuestion}
        onSkip={onSkipQuestion}
      />

      <BaloCard as="section" aria-label="Your brief">
        <div className="border-border flex flex-wrap items-center justify-between gap-x-3 gap-y-1 border-b py-2 pr-3 pl-5">
          <h2 className="text-foreground min-w-0 flex-1 text-base font-semibold break-words">
            {draft.title.trim() || 'Untitled'}
          </h2>
          <button
            type="button"
            onClick={onEditBrief}
            aria-label={REFINE_COPY.editTitleAndDescription}
            className="text-primary hover:text-primary/80 focus-visible:ring-ring inline-flex min-h-11 items-center gap-1 rounded-md px-2 text-sm font-semibold focus-visible:ring-2 focus-visible:outline-none"
          >
            <Pencil className="h-3.5 w-3.5" aria-hidden="true" /> {REFINE_COPY.edit}
          </button>
        </div>
        <div className="space-y-5 p-5">
          <DescriptionBody descriptionHtml={draft.descriptionHtml} isGenerating={isGenerating} />
          {refine.staleStated.length > 0 && (
            <p className="text-muted-foreground text-sm">
              {REFINE_COPY.staleNote}{' '}
              <button
                type="button"
                onClick={onEditBrief}
                className="text-primary hover:text-primary/80 focus-visible:ring-ring inline-flex min-h-11 items-center rounded-sm px-1 font-semibold underline-offset-2 hover:underline focus-visible:ring-2 focus-visible:outline-none"
              >
                {REFINE_COPY.edit}
              </button>
            </p>
          )}
          <div className="divide-border divide-y">
            <FactsList
              refine={refine}
              recordsVisible={recordsVisible}
              timeline={draft.timeline}
              open={open}
              onToggle={toggle}
              onPickFact={onPickFact}
              onSetDeadline={onSetDeadline}
            />
            <BudgetRow
              draft={draft}
              budget={budget}
              open={open === 'budget'}
              onToggle={() => toggle('budget')}
            />
          </div>
          <WorkSection
            draft={draft}
            pickers={pickers}
            unmatchedTagLabels={unmatchedTagLabels}
            unmatchedProductLabels={unmatchedProductLabels}
            adding={open === 'work'}
            onToggleAdding={() => toggle('work')}
          />
        </div>
      </BaloCard>

      <DocumentsBlock draft={draft} documentSharing={documentSharing} onEdit={onEditBrief} />
      <RecipientBlock
        expertName={expertName}
        expertInitials={expertInitials}
        expertAvatarKey={expertAvatarKey}
        routing={draft.routing}
        onEdit={onEditBrief}
      />
      {unavailableNotice}
      {uploading && <p className="text-muted-foreground text-sm">Finishing uploads…</p>}
      {error && (
        <p role="alert" className="text-destructive text-sm">
          {error}
        </p>
      )}
    </div>
  );
}
