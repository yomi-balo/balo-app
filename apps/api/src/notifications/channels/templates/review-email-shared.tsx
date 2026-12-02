import { Section } from '@react-email/components';
import type { CSSProperties, ReactNode } from 'react';
import {
  EmailShell,
  emailColors,
  Lead,
  noticeTones,
  PrimaryButton,
  SecondaryButton,
  SmallNote,
  Title,
} from './email-kit.js';

/**
 * BAL-334 / BAL-338 — shared layout + blocks for the CLIENT-facing project-review
 * email family (`.claude/design-references/email-project-review.jsx`). The variants
 * share one `EmailShell` frame and the amber↔green review-window block:
 *   VARIANT 1 CompletionRequestEmail — engagement-completion-requested.tsx (BAL-334)
 *   VARIANT 2 ReviewReminderEmail    — engagement-review-reminder.tsx      (BAL-338)
 *   VARIANT 3 AutoAcceptedEmail      — engagement-auto-accepted.tsx        (BAL-338)
 *
 * Colours come from the email kit (`emailColors`, `noticeTones`); the blocks here are
 * the review-specific pieces the kit has no equivalent for.
 * TONE (BAL-329, binding): warm + congratulatory; the auto-accept date/consequence
 * stay unmissable (the window block) but framed as "closed out as delivered so
 * nothing stalls", never a deadline threat. All dates are pre-formatted UTC strings.
 */

/** Review-window tone: amber while a decision is open, green once closed out. */
export type ReviewWindowTone = 'warning' | 'success';

const windowPalettes = {
  warning: noticeTones.attention,
  success: noticeTones.success,
} as const;

const windowStyles = {
  kicker: {
    fontSize: '11px',
    fontWeight: '700',
    textTransform: 'uppercase',
    letterSpacing: '0.07em',
    margin: '0 0 6px',
  },
  headline: {
    fontSize: '17px',
    fontWeight: '700',
    color: emailColors.text,
    margin: '0 0 6px',
    lineHeight: '1.4',
  },
  text: {
    fontSize: '13px',
    color: emailColors.text,
    margin: 0,
    lineHeight: '1.6',
  },
} as const satisfies Record<string, CSSProperties>;

/**
 * Long titles overflow the heading, so the family falls back to a generic noun past
 * this length. Lives here (BAL-390) because four templates in the family need
 * the same rule.
 */
export const TITLE_MAX = 42;

/** `titleOr('a very long title…', 'Your project')` → the fallback past 42 chars. */
export function titleOr(title: string, fallback: string): string {
  return title.length > TITLE_MAX ? fallback : title;
}

/**
 * BAL-390 — " across 3 consultations", or an EMPTY string when the count is absent or
 * zero. `consultationCount` is optional on both carrying payloads; every
 * `engagement-case-closed` publisher (the recap and case-surface actions, and BAL-572's
 * inactivity sweep) supplies it via `summariseCaseCloseAnchors`, while `review-nudge` still
 * has none — so every count-bearing sentence in the case family has to read naturally with
 * the clause dropped entirely either way. Shared by `review-nudge` and
 * `engagement-case-closed` so the two never drift.
 */
export function consultationClause(count: number | undefined): string {
  if (count === undefined || count <= 0) return '';
  return count === 1 ? ' across one consultation' : ` across ${count} consultations`;
}

interface ReviewEmailLayoutProps {
  readonly preview: string;
  readonly heading: string;
  readonly subtext: string;
  readonly baseUrl: string;
  readonly children: ReactNode;
}

/** `EmailShell` > Title > Lead (when `subtext` is non-empty) > children. */
export function ReviewEmailLayout({
  preview,
  heading,
  subtext,
  baseUrl,
  children,
}: Readonly<ReviewEmailLayoutProps>) {
  return (
    <EmailShell previewText={preview} baseUrl={baseUrl}>
      <Title>{heading}</Title>
      {subtext.length > 0 ? <Lead>{subtext}</Lead> : null}
      {children}
    </EmailShell>
  );
}

/**
 * Count-aware milestone phrasing for the review email family. The retainer seam lets
 * a ZERO-milestone engagement reach completion, so every count-bearing string must
 * read naturally at 0 / 1 / N — never "all 0 milestones". The zero case drops the
 * count and mirrors the workspace's "no milestones" framing, kept warm for the
 * client's happiest email.
 */
export function milestonePhrases(total: number): {
  readonly previewLead: string;
  readonly subtextLead: string;
  readonly bodyClause: string;
  readonly planValue: string;
  /** "All 4 milestones are done" | "The milestone is done" | "" (drop). */
  readonly doneClause: string;
  /** "all 4 milestones were delivered along the way" | "the milestone was delivered along the way" | "". */
  readonly deliveredAlongClause: string;
} {
  if (total <= 0) {
    return {
      previewLead: 'marked the project complete',
      subtextLead: 'wrapped up the work',
      bodyClause: '',
      planValue: 'No milestones',
      doneClause: '',
      deliveredAlongClause: '',
    };
  }
  if (total === 1) {
    return {
      previewLead: 'delivered the milestone',
      subtextLead: 'delivered every milestone',
      bodyClause: 'the milestone delivered',
      planValue: '1 milestone delivered',
      doneClause: 'The milestone is done',
      deliveredAlongClause: 'the milestone was delivered along the way',
    };
  }
  return {
    previewLead: `delivered all ${total} milestones`,
    subtextLead: 'delivered every milestone',
    bodyClause: `all ${total} milestones delivered`,
    planValue: `All ${total} milestones delivered`,
    doneClause: `All ${total} milestones are done`,
    deliveredAlongClause: `all ${total} milestones were delivered along the way`,
  };
}

interface ReviewWindowBlockProps {
  readonly tone: ReviewWindowTone;
  readonly kicker: string;
  readonly headline: string;
  readonly children: ReactNode;
}

/** The signature review-window block — amber while open, green once closed out. */
export function ReviewWindowBlock({
  tone,
  kicker,
  headline,
  children,
}: Readonly<ReviewWindowBlockProps>) {
  const palette = windowPalettes[tone];
  return (
    <Section
      style={{
        padding: '18px 20px',
        borderRadius: '12px',
        backgroundColor: palette.bg,
        border: `1.5px solid ${palette.border}`,
        margin: '24px 0',
        textAlign: 'center',
      }}
    >
      <p style={{ ...windowStyles.kicker, color: palette.heading }}>{kicker}</p>
      <p style={windowStyles.headline}>{headline}</p>
      <p style={windowStyles.text}>{children}</p>
    </Section>
  );
}

/**
 * BAL-390 — the green "what happens now / all wrapped up" record block, shared by the
 * two terminal CLIENT emails (`ProjectAcceptedEmail` on both acceptance paths, and
 * `CaseClosedEmail`). Each caller supplies only its own closing sentence.
 */
export function WhatHappensNowBlock({ children }: Readonly<{ children: ReactNode }>) {
  return (
    <ReviewWindowBlock tone="success" kicker="What happens now" headline="All wrapped up">
      {children}
    </ReviewWindowBlock>
  );
}

interface ProjectSummaryProps {
  readonly projectTitle: string;
  readonly expertParty: string;
  readonly deliveryPlanValue: string;
  readonly requestedDate: string;
}

const summaryStyles = {
  box: {
    borderRadius: '12px',
    border: `1px solid ${emailColors.border}`,
    margin: '24px 0',
    overflow: 'hidden',
  },
  header: {
    padding: '12px 18px',
    backgroundColor: emailColors.page,
    borderBottom: `1px solid ${emailColors.border}`,
    fontSize: '11px',
    fontWeight: '700',
    color: emailColors.textMuted,
    textTransform: 'uppercase',
    letterSpacing: '0.07em',
  },
  row: {
    padding: '11px 18px',
    borderBottom: `1px solid ${emailColors.border}`,
  },
  rowLast: {
    padding: '11px 18px',
  },
  label: {
    fontSize: '12px',
    color: emailColors.textMuted,
    margin: '0 0 2px',
  },
  value: {
    fontSize: '13.5px',
    fontWeight: '600',
    color: emailColors.text,
    margin: 0,
  },
} as const satisfies Record<string, CSSProperties>;

/** The "The project" summary box (VARIANT 1 only in the design reference). */
export function ProjectSummary({
  projectTitle,
  expertParty,
  deliveryPlanValue,
  requestedDate,
}: Readonly<ProjectSummaryProps>) {
  return (
    <Section style={summaryStyles.box}>
      <div style={summaryStyles.header}>The project</div>
      <div style={summaryStyles.row}>
        <p style={summaryStyles.label}>Project</p>
        <p style={summaryStyles.value}>{projectTitle}</p>
      </div>
      <div style={summaryStyles.row}>
        <p style={summaryStyles.label}>Delivered by</p>
        <p style={summaryStyles.value}>{expertParty}</p>
      </div>
      <div style={summaryStyles.rowLast}>
        <p style={summaryStyles.label}>Delivery plan</p>
        <p style={summaryStyles.value}>
          {deliveryPlanValue} · marked complete {requestedDate}
        </p>
      </div>
    </Section>
  );
}

interface DualCtaProps {
  readonly engagementUrl: string;
}

/** The accept / request-changes dual CTA (VARIANT 1 + VARIANT 2). Deep-links carry the
 * `?action=` param the workspace consumes to auto-open the matching modal (BAL-338). */
export function DualCta({ engagementUrl }: Readonly<DualCtaProps>) {
  return (
    <>
      <PrimaryButton href={`${engagementUrl}?action=accept`}>Accept project</PrimaryButton>
      <SecondaryButton href={`${engagementUrl}?action=request-changes`}>
        Request changes
      </SecondaryButton>
      <SmallNote>
        Accepting confirms delivery as agreed — Balo takes care of the final invoice from there.
        Both buttons open your delivery workspace, where the full plan and delivery notes live.
      </SmallNote>
    </>
  );
}
