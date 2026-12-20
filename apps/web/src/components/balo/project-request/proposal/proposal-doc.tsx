'use client';

import {
  Check,
  DollarSign,
  Download,
  FileText,
  History,
  Layers,
  ListChecks,
  Loader2,
  Paperclip,
  Shield,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import type { ProjectTermsLens } from '@balo/analytics/events';
import { cn } from '@/lib/utils';
import { InlineRating } from '@/components/balo/rating-display';
import {
  EXPERT_PROFILE_ROW,
  ExpertProfileAvatarLink,
  ExpertProfileLink,
} from '@/components/balo/expert-profile-link';
import { formatWholeCurrency } from '@/lib/utils/currency';
import { formatBytes } from '@/components/balo/document-uploader/upload-file';
import { RichTextViewer, isDescriptionEmpty } from '@/components/balo/rich-text-editor';
import { BaloTermsBlock } from './balo-terms-block';
import { NumberedList } from './numbered-list';
import { firstName } from './proposal-name';
import { BALO_TERMS_ADDITIVE_SENTENCE } from './proposal-standard-terms';
import { ProposalTaxStrip } from './proposal-tax-strip';
import { taxAmountSuffix, taxInvoiceNote } from './proposal-tax-copy';
import {
  buildProposalSummaryCells,
  pricingMethodLabel,
  proposalTotalLabel,
} from './proposal-summary-cells';
import type {
  ProposalReviewAttachment,
  ProposalReviewDoc,
  ProposalReviewMilestone,
} from './proposal-review-types';

interface ProposalDocProps {
  doc: ProposalReviewDoc;
  /** Where the doc is shown and who is reading, for the terms link's analytics. */
  termsViewer: { surface: 'proposal' | 'shared'; lens: ProjectTermsLens };
  /**
   * When provided, each anchored section gets `id={sectionIdPrefix + key}` plus a
   * scroll-margin so the section-nav can jump and scroll-spy. Omit it for the
   * expert/admin waiting view, which renders the same content without ids.
   */
  sectionIdPrefix?: string;
  /**
   * CLIENT-audience treatment (BAL-392): replaces the two-item money banner with the
   * summary box — the total on top, then the four-cell detail grid mirroring the PDF
   * (PRICING · EST. TIMELINE · PAYMENT · DELIVERABLES), from one shared derivation.
   *
   * DEFAULT OFF, and off is the shipped two-item banner — which is what the EXPERT
   * submitted view renders. PRICING / PAYMENT / DELIVERABLES is client-commercial
   * framing on an expert screen and the ticket never scopes it. Do not turn it on there.
   */
  showSummaryCells?: boolean;
  /**
   * When provided, each attachment row becomes a button that calls it. Omit it for the
   * surfaces that must not offer a download (the composer preview and the public share page).
   */
  onDownload?: (attachment: ProposalReviewAttachment) => void;
  /** The attachment id currently being fetched, which disables its row and shows a spinner. */
  downloadingId?: string | null;
  /**
   * Set only on the signed-in client proposal page, for a `manage_billing` holder (BAL-712).
   * With no company country the summary box then offers "Add country"; null shows the ask copy.
   */
  countryPrompt?: { companyId: string } | null;
}

/** Props that anchor a section for the nav, or `{}` when un-anchored. */
type SectionAnchor = { id: string; className: string } | Record<string, never>;

/** Small uppercase section heading with a leading icon (mirrors the design ref). */
function SectionLabel({
  icon: Icon,
  children,
}: Readonly<{ icon: LucideIcon; children: React.ReactNode }>): React.JSX.Element {
  return (
    <div className="mb-3 flex items-center gap-2">
      <Icon className="text-muted-foreground h-3.5 w-3.5" aria-hidden="true" />
      <span className="text-muted-foreground text-[11px] font-bold tracking-[0.07em] uppercase">
        {children}
      </span>
    </div>
  );
}

/** Initials avatar fallback. */
function Avatar({ initials }: Readonly<{ initials: string }>): React.JSX.Element {
  return (
    <span className="bg-primary/10 text-primary flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-sm font-semibold">
      {initials}
    </span>
  );
}

/** A red-tinted file-icon tile used by attachment rows. */
function FileTile(): React.JSX.Element {
  return (
    <span className="bg-destructive/10 flex h-[30px] w-[30px] shrink-0 items-center justify-center rounded-lg">
      <FileText className="text-destructive h-3.5 w-3.5" aria-hidden="true" />
    </span>
  );
}

export function ProposalDoc({
  doc,
  termsViewer,
  sectionIdPrefix,
  showSummaryCells = false,
  onDownload,
  downloadingId = null,
  countryPrompt = null,
}: Readonly<ProposalDocProps>): React.JSX.Element {
  const isTM = doc.pricingMethod === 'tm';

  // Anchor a section only when a prefix is given (composer-driven section-nav);
  // the waiting view passes no prefix and renders the same content id-less.
  const anchor = (key: string): SectionAnchor =>
    sectionIdPrefix ? { id: sectionIdPrefix + key, className: 'scroll-mt-20' } : {};

  const hasScope = doc.assumptions.length > 0 || doc.exclusions.length > 0;

  return (
    <div className="flex flex-col gap-[18px]">
      {/* 1 — Header: identity + pills */}
      <div className={cn('flex items-center gap-3', EXPERT_PROFILE_ROW)}>
        <ExpertProfileAvatarLink href={doc.expert.profileHref} surface="proposal_header">
          <Avatar initials={doc.expert.initials} />
        </ExpertProfileAvatarLink>
        <div className="min-w-0 flex-1">
          <p className="text-foreground text-[15px] font-semibold">
            <ExpertProfileLink href={doc.expert.profileHref} surface="proposal_header">
              {doc.expert.name}
            </ExpertProfileLink>
            {doc.expert.company !== null && (
              <span className="text-muted-foreground ml-1 text-xs font-medium">
                · {doc.expert.company}
              </span>
            )}
          </p>
          {(doc.expert.rating !== null || doc.expert.headline !== null) && (
            <span className="text-muted-foreground inline-flex items-center gap-1 text-xs">
              {/*
                ⚠ THE COUNT IS NOT OPTIONAL (BAL-422 AC). An average with no denominator
                reads as settled evidence when it may rest on a single engagement. The
                count rides INSIDE this fragment, so the null path and the ' · ' separator
                below are unchanged.

                ⚠ THE TREATMENT — including the CONTRAST of the count and its accessible
                name — lives in `InlineRating`, not here. It shipped inline as
                `text-muted-foreground/60` at ~12px (about 2.4:1 in light mode, under the
                4.5:1 WCAG AA floor) with the digits exposed bare to a screen reader, which
                announced "4.8 12". Both are fixed once, in one place.
              */}
              {doc.expert.rating !== null && (
                <InlineRating average={doc.expert.rating} count={doc.expert.ratingCount} />
              )}
              {doc.expert.rating !== null && doc.expert.headline !== null && ' · '}
              {doc.expert.headline}
            </span>
          )}
        </div>
        {doc.version > 1 && (
          <span className="border-info/30 bg-info/10 text-info inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-semibold whitespace-nowrap">
            <History className="h-3 w-3" aria-hidden="true" />v{doc.version} · revised
          </span>
        )}
        <span className="border-primary/30 bg-primary/10 text-primary inline-flex items-center rounded-full border px-2.5 py-1 text-xs font-semibold whitespace-nowrap">
          {/*
            ⚠ THE HELPER, NOT A HARDCODED ARM. This pill sits directly above the summary
            box's PRICING cell whenever `showSummaryCells` is on, and used to read
            capital-M `Time & Materials` stacked over the cell's canonical
            `Time & materials`. Capital-M is RETIRED on both client surfaces (BAL-392);
            reading the shared helper is what stops the pair drifting apart again.
          */}
          {pricingMethodLabel(doc.pricingMethod)}
        </span>
      </div>

      {/* 2 — Money / timeframe banner (default), or the client summary box (BAL-392) */}
      {showSummaryCells ? (
        <SummaryCells doc={doc} countryPrompt={countryPrompt} />
      ) : (
        <div className="border-border from-primary/[0.07] to-primary/[0.02] flex items-end justify-between gap-3 rounded-2xl border bg-gradient-to-br p-[18px]">
          <div>
            <p className="text-muted-foreground text-[11px] font-bold tracking-[0.05em] uppercase">
              {isTM ? 'Estimated total' : 'Fixed price'}
            </p>
            <p className="text-foreground mt-0.5 text-[30px] leading-none font-extrabold tabular-nums">
              {formatWholeCurrency(doc.priceCents, doc.currency)}
              {isTM && <span className="text-muted-foreground text-sm font-semibold"> est.</span>}
            </p>
          </div>
          <div className="text-right">
            <p className="text-muted-foreground text-[11px] font-bold tracking-[0.05em] uppercase">
              Est. timeframe
            </p>
            <p className="text-foreground mt-0.5 text-base font-semibold">
              {doc.timeframeWeeks === null ? '—' : `~${doc.timeframeWeeks} weeks`}
            </p>
          </div>
        </div>
      )}

      {/* 3 — Overview */}
      <section {...anchor('overview')}>
        <SectionLabel icon={FileText}>Overview</SectionLabel>
        <RichTextViewer value={doc.overviewHtml} />
      </section>

      {/* 4 — Milestones & deliverables */}
      <section {...anchor('milestones')}>
        <SectionLabel icon={Layers}>Milestones &amp; deliverables</SectionLabel>
        <div className="flex flex-col gap-2">
          {doc.milestones.map((milestone, index) => (
            <MilestoneRow
              key={milestone.id}
              milestone={milestone}
              index={index}
              showValue={!isTM}
              currency={doc.currency}
            />
          ))}
        </div>
      </section>

      {/* 5 — Assumptions and exclusions (omitted when both lists are empty) */}
      {hasScope && (
        <section {...anchor('scope')}>
          <SectionLabel icon={ListChecks}>Assumptions and exclusions</SectionLabel>
          <div className="flex flex-col gap-4">
            {doc.assumptions.length > 0 && (
              <ClauseGroup
                heading="Assumptions"
                lead={`${firstName(doc.expert.name)}’s price and timeline rely on these.`}
                items={doc.assumptions}
              />
            )}
            {doc.exclusions.length > 0 && (
              <ClauseGroup
                heading="Not included"
                lead="Outside this proposal."
                items={doc.exclusions}
              />
            )}
          </div>
        </section>
      )}

      {/* 6 — Payment terms (adaptive) */}
      <section {...anchor('payment')}>
        <SectionLabel icon={DollarSign}>Payment terms</SectionLabel>
        {isTM ? <TmTerms doc={doc} /> : <FixedTerms doc={doc} />}
      </section>

      {/* 7 — Terms: Balo's Project T&Cs, then the expert's additional terms */}
      <section {...anchor('terms')}>
        <SectionLabel icon={Shield}>Terms</SectionLabel>
        <div className="flex flex-col gap-4">
          <BaloTermsBlock
            where={termsViewer.surface}
            lens={termsViewer.lens}
            acceptance={
              doc.status === 'accepted' ? { termsVersion: doc.acceptedTermsVersion } : undefined
            }
            pricingMethod={doc.pricingMethod}
            companyName={doc.clientCompanyName}
          />
          {doc.additionalTerms.length > 0 && (
            <ClauseGroup
              heading={`${doc.expert.name}’s additional terms`}
              lead={BALO_TERMS_ADDITIVE_SENTENCE}
              items={doc.additionalTerms}
            />
          )}
        </div>
      </section>

      {/* 8 — Attachments */}
      {doc.attachments.length > 0 && (
        <section {...anchor('attachments')}>
          <SectionLabel icon={Paperclip}>Attachments</SectionLabel>
          <div className="flex flex-col gap-2">
            {doc.attachments.map((attachment) => (
              <AttachmentRow
                key={attachment.id}
                attachment={attachment}
                onDownload={onDownload}
                downloading={downloadingId === attachment.id}
              />
            ))}
          </div>
        </section>
      )}
    </div>
  );
}

/** One heading, a lead-in line and its numbered list. */
function ClauseGroup({
  heading,
  lead,
  items,
}: Readonly<{ heading: string; lead: string; items: readonly string[] }>): React.JSX.Element {
  return (
    <div>
      <h3 className="text-foreground text-[13.5px] font-semibold">{heading}</h3>
      <p className="text-muted-foreground mt-0.5 mb-2 text-xs">{lead}</p>
      <NumberedList items={items} />
    </div>
  );
}

/**
 * The client summary box (BAL-392) — the same four cells, labels, order and derivation as
 * the PDF, so the document a client may sign against and the page they accept on cannot
 * make different statements about the deal.
 *
 * Hairlines come from `gap-px` + `bg-border` on the `<dl>` with `bg-card` cells rather
 * than per-cell borders: it reflows correctly between 4-up and 2×2 with no index
 * arithmetic, and draws the inter-row hairline on mobile too. The `title` on a truncated
 * value is a supplement, never the only explanation — the full schedule is in PAYMENT
 * TERMS below.
 */
function SummaryCells({
  doc,
  countryPrompt,
}: Readonly<{
  doc: ProposalReviewDoc;
  countryPrompt: { companyId: string } | null;
}>): React.JSX.Element {
  const isTM = doc.pricingMethod === 'tm';
  const cells = buildProposalSummaryCells(doc);
  return (
    <div className="border-border overflow-hidden rounded-2xl border">
      <div className="border-border bg-card flex items-end justify-between gap-3 border-b px-4 py-[14px]">
        <p className="text-muted-foreground truncate text-[11px] font-bold tracking-[0.05em] uppercase">
          {proposalTotalLabel(doc.pricingMethod)}
        </p>
        <p className="text-foreground text-[30px] leading-none font-extrabold whitespace-nowrap tabular-nums">
          {formatWholeCurrency(doc.priceCents, doc.currency)}
          {isTM && <span className="text-muted-foreground text-sm font-semibold"> est.</span>}
          <span className="text-muted-foreground text-sm font-semibold">
            {taxAmountSuffix(doc)}
          </span>
        </p>
      </div>
      <ProposalTaxStrip doc={doc} countryPrompt={countryPrompt} />
      <dl
        data-testid="proposal-summary-cells"
        className="bg-border grid grid-cols-2 gap-px sm:grid-cols-4"
      >
        {cells.map((cell) => (
          <div key={cell.key} className="bg-card px-3.5 py-2.5">
            <dt className="text-muted-foreground text-[10px] font-bold tracking-[0.06em] uppercase">
              {cell.label}
            </dt>
            <dd
              className="text-foreground mt-1 truncate text-[13.5px] font-semibold"
              title={cell.value}
            >
              {cell.value}
            </dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

function MilestoneRow({
  milestone,
  index,
  showValue,
  currency,
}: Readonly<{
  milestone: ProposalReviewMilestone;
  index: number;
  showValue: boolean;
  currency: string;
}>): React.JSX.Element {
  const valueCents = milestone.valueCents ?? 0;
  const hasDescription =
    milestone.descriptionHtml !== null && !isDescriptionEmpty(milestone.descriptionHtml);
  return (
    <div className="border-border bg-card flex gap-3 rounded-xl border p-4">
      <span className="bg-primary/10 text-primary flex h-[26px] w-[26px] shrink-0 items-center justify-center rounded-lg text-[13px] font-semibold">
        {index + 1}
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex justify-between gap-2.5">
          <p className="text-foreground text-sm font-semibold">{milestone.title}</p>
          {showValue && valueCents > 0 && (
            <p className="text-foreground shrink-0 text-sm font-semibold tabular-nums">
              {formatWholeCurrency(valueCents, currency)}
            </p>
          )}
        </div>
        {hasDescription && (
          <div className="mt-1.5">
            <RichTextViewer value={milestone.descriptionHtml ?? ''} />
          </div>
        )}
        {milestone.acceptanceCriteria !== null && milestone.acceptanceCriteria !== '' && (
          <p className="text-muted-foreground mt-1.5 flex items-center gap-1.5 text-xs">
            <Check className="text-success h-3 w-3 shrink-0" aria-hidden="true" />
            <span>
              <span className="font-medium">Done when: </span>
              {milestone.acceptanceCriteria}
            </span>
          </p>
        )}
      </div>
    </div>
  );
}

function FixedTerms({ doc }: Readonly<{ doc: ProposalReviewDoc }>): React.JSX.Element {
  const { installments, priceCents, currency } = doc;
  const suffix = taxAmountSuffix(doc);
  const invoiceNote = taxInvoiceNote(doc);
  return (
    <div className="flex flex-col gap-2">
      <div className="border-border flex h-[38px] overflow-hidden rounded-[10px] border">
        {installments.map((inst, i) => (
          <div
            key={inst.id}
            className={cn(
              'flex items-center justify-center text-xs font-bold',
              i === 0 ? 'bg-primary text-primary-foreground' : 'bg-muted/40 text-muted-foreground'
            )}
            style={{ flexGrow: inst.pct, flexBasis: 0 }}
          >
            {inst.pct}%
          </div>
        ))}
      </div>
      {installments.map((inst, i) => (
        <div key={inst.id} className="flex items-center justify-between gap-2.5 px-1 py-2">
          <div className="flex items-center gap-2">
            <span
              className={cn(
                'h-2.5 w-2.5 shrink-0 rounded-sm',
                i === 0 ? 'bg-primary' : 'bg-border'
              )}
            />
            <span className="text-foreground text-[13.5px] font-semibold">
              {inst.label} —{' '}
              {formatWholeCurrency(Math.round((priceCents * inst.pct) / 100), currency)}
              {suffix}
            </span>
          </div>
          <span className="text-muted-foreground text-xs">{inst.pct}%</span>
        </div>
      ))}
      {invoiceNote !== null && <p className="text-muted-foreground px-1 text-xs">{invoiceNote}</p>}
    </div>
  );
}

function TmTerms({ doc }: Readonly<{ doc: ProposalReviewDoc }>): React.JSX.Element {
  const suffix = taxAmountSuffix(doc);
  const invoiceNote = taxInvoiceNote(doc);
  const deposit =
    doc.depositCents === null
      ? null
      : `${formatWholeCurrency(doc.depositCents, doc.currency)}${suffix} deposit on acceptance`;
  const rate =
    doc.rateCents === null
      ? null
      : `${formatWholeCurrency(doc.rateCents, doc.currency)}/hr${suffix}`;
  const invoiced = doc.cadence === null ? null : `Invoiced ${doc.cadence}`;
  const parts = [deposit, rate, invoiced].filter((p): p is string => p !== null);

  return (
    <div className="border-border rounded-xl border px-4 py-3.5">
      <p className="text-foreground text-[13.5px] leading-relaxed">
        {parts.length > 0 ? <span className="font-semibold">{parts.join(', then ')}. </span> : null}
        {formatWholeCurrency(doc.priceCents, doc.currency)}
        {suffix} is an estimate, not a cap.
      </p>
      {invoiceNote !== null && (
        <p className="text-muted-foreground mt-1.5 text-xs">{invoiceNote}</p>
      )}
    </div>
  );
}

const ATTACHMENT_ROW_CLASS =
  'border-border bg-card flex min-h-11 w-full items-center gap-3 rounded-xl border px-3.5 py-2.5 text-left';

function AttachmentRow({
  attachment,
  onDownload,
  downloading,
}: Readonly<{
  attachment: ProposalReviewAttachment;
  onDownload: ((attachment: ProposalReviewAttachment) => void) | undefined;
  downloading: boolean;
}>): React.JSX.Element {
  const body = (
    <>
      <FileTile />
      <div className="min-w-0 flex-1">
        <p className="text-foreground truncate text-[13px] font-semibold">{attachment.fileName}</p>
        <p className="text-muted-foreground text-[11.5px]">{formatBytes(attachment.sizeBytes)}</p>
      </div>
    </>
  );

  if (onDownload === undefined) {
    return <div className={ATTACHMENT_ROW_CLASS}>{body}</div>;
  }

  return (
    <button
      type="button"
      onClick={() => onDownload(attachment)}
      disabled={downloading}
      aria-label={`Download ${attachment.fileName}`}
      className={cn(
        ATTACHMENT_ROW_CLASS,
        'hover:bg-muted/40 focus-visible:ring-ring transition-colors focus-visible:ring-2 focus-visible:outline-none disabled:cursor-wait disabled:opacity-70'
      )}
    >
      {body}
      {downloading ? (
        <Loader2
          className="text-muted-foreground h-4 w-4 shrink-0 animate-spin"
          aria-hidden="true"
        />
      ) : (
        <Download className="text-muted-foreground h-4 w-4 shrink-0" aria-hidden="true" />
      )}
    </button>
  );
}
