'use client';

import { Pencil, FileText, Image as ImageIcon, MessageSquare } from 'lucide-react';
import { RichTextViewer } from '@/components/balo/rich-text-editor';
import { formatBytes } from '@/components/balo/document-uploader/upload-file';
import {
  DocumentShareTag,
  type DocumentSharing,
} from '@/components/balo/document-uploader/document-share-controls';
import { formatBudgetRange } from '@/lib/utils/currency';
import { ExpertAvatarMedia, MatchMedia } from './recipient-media';
import { allDraftDocuments, type ProjectDraft } from './use-project-draft';

interface ReviewSummaryProps {
  draft: ProjectDraft;
  /** BAL-589 — present only on a case-mounted ("Convert to project") request. Renders a
   *  "Linked to case: {title}" line below the document list. */
  sourceCaseTitle?: string;
  /** Expert display data. Absent → context-free mode: the routing block reads as a match. */
  expertName?: string;
  expertInitials?: string;
  expertAvatarKey?: string | null;
  /** id→name maps for rendering tag/product chips read-only. */
  tagNameMap: Record<string, string>;
  productNameMap: Record<string, string>;
  /** Jump back to the manual step to edit. */
  onEdit: () => void;
  /**
   * BAL-254 — the AI provenance banner, rendered above the routing block when
   * `draft.source === 'ai'`. Absent renders byte-identical to the manual path.
   */
  aiBanner?: React.ReactNode;
  /** BAL-254 — display-only concept labels the parse could not map to a live taxonomy id. */
  unmatchedTagLabels?: string[];
  unmatchedProductLabels?: string[];
  /** BAL-254 — the Regenerate sub-state: swaps each block's content for a skeleton pulse. */
  skeleton?: boolean;
  /**
   * BAL-721 — raise mode only. Present: each document is tagged Shared or Brief only and a line
   * explains who can't open the private ones. Absent (a client's own request): every file is
   * shared, so nothing is tagged.
   */
  documentSharing?: DocumentSharing;
}

/**
 * The note under the review's file list when at least one file is private, or `null` when every
 * file is shared (or there are none). `readByBrief` is true on the AI path, where a private file
 * still feeds the brief; on the write-it-yourself path nothing reads it, so the line says only
 * that it is not attached.
 */
export function privateFilesLine(
  count: number,
  companyName: string,
  readByBrief: boolean
): string | null {
  if (count <= 0) return null;
  const subject = count === 1 ? '1 file is' : `${count} files are`;
  const object = count === 1 ? 'it' : 'them';
  if (readByBrief) {
    return `${subject} used for the brief only. The expert and ${companyName} won't be able to open ${object}.`;
  }
  return `${subject} private: ${object === 'it' ? "it won't" : "they won't"} be attached to the request, so the expert and ${companyName} won't be able to open ${object}.`;
}

/**
 * The private-files note for a review whose files were not all read by the brief: one line for
 * the files the brief read and one for those it did not (added on the write-it-yourself step),
 * each present only when it has files. `null` when no file is private.
 */
function joinedPrivateLines(
  documents: readonly { r2Key: string }[],
  sharing: DocumentSharing
): string | null {
  const unshared = documents.filter((doc) => !sharing.isShared(doc.r2Key));
  const readCount = unshared.filter(
    (doc) => sharing.isReadByBrief?.(doc.r2Key) ?? sharing.readByBrief !== false
  ).length;
  const lines = [
    privateFilesLine(readCount, sharing.clientCompanyName, true),
    privateFilesLine(unshared.length - readCount, sharing.clientCompanyName, false),
  ].filter((line): line is string => line !== null);
  return lines.length === 0 ? null : lines.join(' ');
}

/** BAL-254 — the skeleton-pulse treatment for the Regenerate sub-state (`layouts-states.md`). */
function SkeletonBar({ className }: Readonly<{ className: string }>): React.JSX.Element {
  return <div className={`bg-muted animate-pulse rounded ${className}`} aria-hidden="true" />;
}

interface SummaryBlockProps {
  label: string;
  onEdit: () => void;
  /** Names the Edit button for assistive tech where the block alone is not enough. */
  editLabel?: string;
  children: React.ReactNode;
}

function SummaryBlock({
  label,
  onEdit,
  editLabel,
  children,
}: Readonly<SummaryBlockProps>): React.JSX.Element {
  return (
    <div className="border-border bg-card rounded-xl border p-4">
      <div className="mb-2 flex items-center justify-between">
        <span className="text-muted-foreground text-[11px] font-bold tracking-wide uppercase">
          {label}
        </span>
        <button
          type="button"
          onClick={onEdit}
          aria-label={editLabel}
          className="text-primary hover:text-primary/80 focus-visible:ring-ring inline-flex min-h-11 items-center gap-1 rounded-md px-2 text-xs font-semibold focus-visible:ring-2 focus-visible:outline-none"
        >
          <Pencil className="h-3 w-3" aria-hidden="true" /> Edit
        </button>
      </div>
      {children}
    </div>
  );
}

function ReadOnlyChips({
  ids,
  nameMap,
}: Readonly<{ ids: string[]; nameMap: Record<string, string> }>): React.JSX.Element {
  if (ids.length === 0) {
    return <p className="text-muted-foreground text-sm">None</p>;
  }
  return (
    <div className="flex flex-wrap gap-2">
      {ids.map((id) => (
        <span
          key={id}
          className="border-primary/40 bg-primary/5 text-primary inline-flex items-center rounded-lg border px-3 py-1.5 text-[13px] font-medium"
        >
          {nameMap[id] ?? id}
        </span>
      ))}
    </div>
  );
}

/** The hint under a chip list for concepts the draft mentioned that are not in the live list. */
export function UnmatchedLabelsNote({
  labels,
}: Readonly<{ labels: readonly string[] }>): React.JSX.Element {
  return (
    <p className="text-muted-foreground mt-2 text-xs leading-relaxed">
      Also mentioned but not in our list: {labels.join(', ')}. Add these in the brief text if they
      matter, or pick the closest match above.
    </p>
  );
}

/** Who the request goes to: the named expert (Direct) or "we'll match you" (everything else). */
export function RecipientBlock({
  expertName,
  expertInitials,
  expertAvatarKey,
  routing,
  onEdit,
}: Readonly<{
  expertName?: string;
  expertInitials?: string;
  expertAvatarKey?: string | null;
  routing: ProjectDraft['routing'];
  onEdit: () => void;
}>): React.JSX.Element {
  // Direct routing only resolves to a named expert when one is bound; every other draft reads as
  // a match.
  const directToNamedExpert = routing === 'direct' && expertName !== undefined;
  const routingLabel = directToNamedExpert
    ? `Going to ${expertName}`
    : "We'll match you with an expert";
  return (
    <div className="border-primary/30 bg-primary/[0.04] flex items-center gap-3 rounded-xl border p-4">
      {directToNamedExpert ? (
        <ExpertAvatarMedia avatarKey={expertAvatarKey} initials={expertInitials ?? ''} />
      ) : (
        <MatchMedia />
      )}
      <div className="min-w-0 flex-1">
        <p className="text-foreground text-sm font-semibold">{routingLabel}</p>
      </div>
      <button
        type="button"
        onClick={onEdit}
        aria-label="Edit recipient"
        className="text-primary hover:text-primary/80 focus-visible:ring-ring inline-flex min-h-11 items-center gap-1 rounded-md px-2 text-xs font-semibold focus-visible:ring-2 focus-visible:outline-none"
      >
        <Pencil className="h-3 w-3" aria-hidden="true" /> Edit
      </button>
    </div>
  );
}

/** The request's files with, in raise mode, who can open each one. */
export function DocumentsBlock({
  draft,
  documentSharing,
  onEdit,
}: Readonly<{
  draft: Pick<ProjectDraft, 'documents' | 'caseFileSelections'>;
  documentSharing?: DocumentSharing;
  onEdit: () => void;
}>): React.JSX.Element {
  // ⚠ Every document the request carries: the uploader's own PLUS every
  // case-file copy, which `draft.documents` alone never holds.
  const documents = allDraftDocuments(draft);
  const privateLine =
    documentSharing === undefined ? null : joinedPrivateLines(documents, documentSharing);
  return (
    <SummaryBlock label="Documents" onEdit={onEdit} editLabel="Edit files">
      {documents.length === 0 ? (
        <p className="text-muted-foreground text-sm">None</p>
      ) : (
        <ul className="space-y-1.5">
          {documents.map((doc) => {
            const Glyph = doc.contentType.startsWith('image/') ? ImageIcon : FileText;
            return (
              <li key={doc.r2Key} className="flex items-center gap-2 text-sm">
                <Glyph className="text-muted-foreground h-4 w-4 shrink-0" aria-hidden="true" />
                <span className="text-foreground truncate">{doc.fileName}</span>
                <span className="text-muted-foreground ml-auto font-mono text-xs tabular-nums">
                  {formatBytes(doc.sizeBytes)}
                </span>
                {documentSharing && (
                  <DocumentShareTag
                    shared={documentSharing.isShared(doc.r2Key)}
                    readByBrief={
                      documentSharing.isReadByBrief?.(doc.r2Key) ?? documentSharing.readByBrief
                    }
                  />
                )}
              </li>
            );
          })}
        </ul>
      )}
      {privateLine !== null && (
        <p className="text-muted-foreground mt-2 text-xs leading-relaxed">{privateLine}</p>
      )}
    </SummaryBlock>
  );
}

/**
 * Read-only review of the brief (design §3 review step). Renders each editable
 * field as a summary block with an "Edit" link back to `manual`. The description
 * is shown through the locked read-only viewer (HTML re-parsed through the
 * allow-list), so the user verifies exactly what the expert will receive.
 */
export function ReviewSummary({
  draft,
  sourceCaseTitle,
  expertName,
  expertInitials,
  expertAvatarKey,
  tagNameMap,
  productNameMap,
  onEdit,
  aiBanner,
  unmatchedTagLabels,
  unmatchedProductLabels,
  skeleton = false,
  documentSharing,
}: Readonly<ReviewSummaryProps>): React.JSX.Element {
  return (
    <div className="space-y-3">
      {aiBanner}
      <RecipientBlock
        expertName={expertName}
        expertInitials={expertInitials}
        expertAvatarKey={expertAvatarKey}
        routing={draft.routing}
        onEdit={onEdit}
      />

      <SummaryBlock label="Project title" onEdit={onEdit}>
        {skeleton ? (
          <SkeletonBar className="h-5 w-3/4" />
        ) : (
          <p className="text-foreground text-sm">{draft.title.trim() || 'Untitled'}</p>
        )}
      </SummaryBlock>

      <SummaryBlock label="Description" onEdit={onEdit}>
        {skeleton ? (
          <div className="space-y-2">
            <SkeletonBar className="h-3.5 w-full" />
            <SkeletonBar className="h-3.5 w-full" />
            <SkeletonBar className="h-3.5 w-2/3" />
          </div>
        ) : (
          <RichTextViewer value={draft.descriptionHtml} />
        )}
      </SummaryBlock>

      <SummaryBlock label="Project type" onEdit={onEdit}>
        {skeleton ? (
          <div className="flex flex-wrap gap-2">
            <SkeletonBar className="h-6 w-16 rounded-full" />
            <SkeletonBar className="h-6 w-16 rounded-full" />
          </div>
        ) : (
          <ReadOnlyChips ids={draft.tagIds} nameMap={tagNameMap} />
        )}
        {!skeleton && unmatchedTagLabels !== undefined && unmatchedTagLabels.length > 0 && (
          <UnmatchedLabelsNote labels={unmatchedTagLabels} />
        )}
      </SummaryBlock>

      <SummaryBlock label="Salesforce products" onEdit={onEdit}>
        {skeleton ? (
          <div className="flex flex-wrap gap-2">
            <SkeletonBar className="h-6 w-16 rounded-full" />
            <SkeletonBar className="h-6 w-16 rounded-full" />
          </div>
        ) : (
          <ReadOnlyChips ids={draft.productIds} nameMap={productNameMap} />
        )}
        {!skeleton && unmatchedProductLabels !== undefined && unmatchedProductLabels.length > 0 && (
          <UnmatchedLabelsNote labels={unmatchedProductLabels} />
        )}
      </SummaryBlock>

      <SummaryBlock label="Budget & timeline" onEdit={onEdit}>
        <dl className="space-y-1.5">
          <div className="flex items-center justify-between gap-3 text-sm">
            <dt className="text-muted-foreground">Budget</dt>
            <dd className="text-foreground text-right font-medium">
              {formatBudgetRange(draft.budgetMinCents, draft.budgetMaxCents, 'aud') ??
                'Not specified'}
            </dd>
          </div>
          <div className="flex items-center justify-between gap-3 text-sm">
            <dt className="text-muted-foreground">Timeline</dt>
            <dd className="text-foreground text-right font-medium">
              {draft.timeline ?? 'Not specified'}
            </dd>
          </div>
        </dl>
      </SummaryBlock>

      <DocumentsBlock draft={draft} documentSharing={documentSharing} onEdit={onEdit} />

      {sourceCaseTitle !== undefined && (
        <p className="text-muted-foreground flex items-center gap-1.5 text-xs">
          <MessageSquare className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          Linked to case: {sourceCaseTitle}
        </p>
      )}
    </div>
  );
}
