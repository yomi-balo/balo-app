import type { ReactElement, ReactNode } from 'react';
import { Notice, Paragraph } from './email-kit.js';
import { NoticeShell, ViewProjectCta } from './notice-shell.js';

/**
 * The change-order emails, one component per email, on the platform `EmailShell` primitives.
 *
 *   ChangeOrderRequestedExpertEmail — change_order.requested → expert (act)
 *   ChangeOrderSentClientEmail      — change_order.sent      → client (review)
 *   ChangeOrderApprovedExpertEmail  — change_order.approved  → expert (warm)
 *   ChangeOrderApprovedAdminEmail   — change_order.approved  → admins (no amounts)
 *   ChangeOrderDeclinedExpertEmail  — change_order.declined  → expert (reason verbatim)
 *   ChangeOrderAnsweredClientEmail  — change_order.answered  → client (answer verbatim)
 *
 * Fee concealment: the client email takes the CLIENT price label only and the expert email the
 * EXPERT price label only; the admin email takes no figure at all. Retrospective copy names the
 * person "@ org"; prospective copy names the party.
 */

interface ChangeOrderShellProps {
  readonly previewText: string;
  readonly heading: string;
  readonly firstName: string;
  readonly engagementUrl: string;
  readonly ctaLabel: string;
  readonly baseUrl: string;
  readonly children: ReactNode;
}

function ChangeOrderShell({
  engagementUrl,
  ctaLabel,
  children,
  ...shell
}: Readonly<ChangeOrderShellProps>): ReactElement {
  return (
    <NoticeShell {...shell}>
      {children}
      <ViewProjectCta engagementUrl={engagementUrl} label={ctaLabel} />
    </NoticeShell>
  );
}

function NoteCallout({ heading, text }: Readonly<{ heading: string; text: string }>): ReactElement {
  return (
    <Notice tone="neutral" heading={heading}>
      {text}
    </Notice>
  );
}

// ── change_order.requested → EXPERT (act) ────────────────────────
export interface ChangeOrderRequestedExpertEmailProps {
  readonly firstName: string;
  readonly actorClientLabel: string;
  readonly projectTitle: string;
  readonly note: string;
  readonly engagementUrl: string;
  readonly baseUrl: string;
}

export function ChangeOrderRequestedExpertEmail({
  firstName = 'there',
  actorClientLabel = 'The client',
  projectTitle = 'your project',
  note = '',
  engagementUrl,
  baseUrl,
}: Readonly<ChangeOrderRequestedExpertEmailProps>) {
  return (
    <ChangeOrderShell
      previewText={`${actorClientLabel} asked for a change to ${projectTitle}.`}
      heading="A change was requested"
      firstName={firstName}
      engagementUrl={engagementUrl}
      ctaLabel="Open the project"
      baseUrl={baseUrl}
    >
      <Paragraph>
        {actorClientLabel} asked for a change to <strong>{projectTitle}</strong>.
      </Paragraph>
      <NoteCallout heading="What they asked for" text={note} />
      <Paragraph>
        Propose a change if it affects scope or price, or answer it from the project page.
      </Paragraph>
    </ChangeOrderShell>
  );
}

// ── change_order.sent → CLIENT (review) ──────────────────────────
export interface ChangeOrderSentClientEmailProps {
  readonly firstName: string;
  readonly actorExpertLabel: string;
  readonly projectTitle: string;
  /** The approving party; the copy names it so a requester who cannot approve is not misled. */
  readonly clientCompanyName: string;
  readonly summary: string;
  readonly linesAdded: number;
  readonly linesEdited: number;
  readonly linesRemoved: number;
  /** Pre-formatted CLIENT price change (fixed) or estimate change (T&M); absent ⇒ no line. */
  readonly changeLabel?: string;
  readonly engagementUrl: string;
  readonly baseUrl: string;
}

export function ChangeOrderSentClientEmail({
  firstName = 'there',
  actorExpertLabel = 'Your expert',
  projectTitle = 'your project',
  clientCompanyName = 'the client',
  summary = '',
  linesAdded = 0,
  linesEdited = 0,
  linesRemoved = 0,
  changeLabel,
  engagementUrl,
  baseUrl,
}: Readonly<ChangeOrderSentClientEmailProps>) {
  return (
    <ChangeOrderShell
      previewText={`${actorExpertLabel} proposed a change to ${projectTitle}. Nothing changes unless ${clientCompanyName} approves it.`}
      heading="A change is waiting for review"
      firstName={firstName}
      engagementUrl={engagementUrl}
      ctaLabel="Review the change"
      baseUrl={baseUrl}
    >
      <Paragraph>
        {actorExpertLabel} proposed a change to <strong>{projectTitle}</strong>.
      </Paragraph>
      <NoteCallout heading="What's changing and why" text={summary} />
      <Paragraph>
        {linesAdded} added · {linesEdited} edited · {linesRemoved} removed
      </Paragraph>
      {changeLabel ? <Paragraph>{changeLabel}</Paragraph> : null}
      <Paragraph>
        Nothing changes unless {clientCompanyName} approves it. Approved changes are settled on the
        final invoice.
      </Paragraph>
    </ChangeOrderShell>
  );
}

// ── change_order.approved → EXPERT (warm) ────────────────────────
export interface ChangeOrderApprovedExpertEmailProps {
  readonly firstName: string;
  readonly actorClientLabel: string;
  readonly projectTitle: string;
  readonly approvedOn: string;
  /** 'tm' switches the "what was updated" sentence to estimates (and the cap when it moved). */
  readonly pricingMethod?: 'fixed' | 'tm';
  /** T&M only: the cap moved with this change. */
  readonly capMoved?: boolean;
  /** Pre-formatted EXPERT price/cap change and estimate change; absent ⇒ no line. */
  readonly changeLabel?: string;
  readonly engagementUrl: string;
  readonly baseUrl: string;
}

function approvedUpdateSentence(pricingMethod: 'fixed' | 'tm', capMoved: boolean): string {
  if (pricingMethod !== 'tm') {
    return 'The plan and price are updated — the difference is settled at the end of the project.';
  }
  return capMoved
    ? 'The plan, estimates and cap are updated.'
    : 'The plan and estimates are updated.';
}

export function ChangeOrderApprovedExpertEmail({
  firstName = 'there',
  actorClientLabel = 'The client',
  projectTitle = 'your project',
  approvedOn,
  pricingMethod = 'fixed',
  capMoved = false,
  changeLabel,
  engagementUrl,
  baseUrl,
}: Readonly<ChangeOrderApprovedExpertEmailProps>) {
  return (
    <ChangeOrderShell
      previewText={`${actorClientLabel} approved your change to ${projectTitle}.`}
      heading="Your change was approved 🎉"
      firstName={firstName}
      engagementUrl={engagementUrl}
      ctaLabel="Open the project"
      baseUrl={baseUrl}
    >
      <Paragraph>
        {actorClientLabel} approved your change to <strong>{projectTitle}</strong> on {approvedOn}.{' '}
        {approvedUpdateSentence(pricingMethod, capMoved)}
      </Paragraph>
      {changeLabel ? <Paragraph>{changeLabel}</Paragraph> : null}
    </ChangeOrderShell>
  );
}

// ── change_order.approved → ADMINS (no amounts) ──────────────────
export interface ChangeOrderApprovedAdminEmailProps {
  readonly firstName: string;
  readonly actorClientLabel: string;
  readonly expertParty: string;
  readonly projectTitle: string;
  readonly engagementUrl: string;
  readonly baseUrl: string;
}

export function ChangeOrderApprovedAdminEmail({
  firstName = 'there',
  actorClientLabel = 'The client',
  expertParty = 'the expert',
  projectTitle = 'the project',
  engagementUrl,
  baseUrl,
}: Readonly<ChangeOrderApprovedAdminEmailProps>) {
  return (
    <ChangeOrderShell
      previewText={`Change approved on ${projectTitle}.`}
      heading="Change approved"
      firstName={firstName}
      engagementUrl={engagementUrl}
      ctaLabel="Open the engagement"
      baseUrl={baseUrl}
    >
      <Paragraph>
        {actorClientLabel} approved a change from {expertParty} on <strong>{projectTitle}</strong>.
        Figures are on the project page.
      </Paragraph>
    </ChangeOrderShell>
  );
}

// ── change_order.declined → EXPERT (reason verbatim) ─────────────
export interface ChangeOrderDeclinedExpertEmailProps {
  readonly firstName: string;
  readonly actorClientLabel: string;
  readonly projectTitle: string;
  readonly reason: string;
  readonly engagementUrl: string;
  readonly baseUrl: string;
}

export function ChangeOrderDeclinedExpertEmail({
  firstName = 'there',
  actorClientLabel = 'The client',
  projectTitle = 'your project',
  reason = '',
  engagementUrl,
  baseUrl,
}: Readonly<ChangeOrderDeclinedExpertEmailProps>) {
  return (
    <ChangeOrderShell
      previewText={`${actorClientLabel} declined the change to ${projectTitle}.`}
      heading="The change was declined"
      firstName={firstName}
      engagementUrl={engagementUrl}
      ctaLabel="Open the project"
      baseUrl={baseUrl}
    >
      <Paragraph>
        {actorClientLabel} declined the change to <strong>{projectTitle}</strong>.
      </Paragraph>
      <NoteCallout heading="Their reason" text={reason} />
      <Paragraph>You can propose a different change from the project page.</Paragraph>
    </ChangeOrderShell>
  );
}

// ── change_order.answered → CLIENT (answer verbatim) ─────────────
export interface ChangeOrderAnsweredClientEmailProps {
  readonly firstName: string;
  readonly actorExpertLabel: string;
  readonly projectTitle: string;
  readonly answer: string;
  readonly engagementUrl: string;
  readonly baseUrl: string;
}

export function ChangeOrderAnsweredClientEmail({
  firstName = 'there',
  actorExpertLabel = 'Your expert',
  projectTitle = 'your project',
  answer = '',
  engagementUrl,
  baseUrl,
}: Readonly<ChangeOrderAnsweredClientEmailProps>) {
  return (
    <ChangeOrderShell
      previewText={`${actorExpertLabel} answered your change request on ${projectTitle}.`}
      heading="Your request was answered"
      firstName={firstName}
      engagementUrl={engagementUrl}
      ctaLabel="Open the project"
      baseUrl={baseUrl}
    >
      <Paragraph>
        {actorExpertLabel} answered your change request on <strong>{projectTitle}</strong>.
      </Paragraph>
      <NoteCallout heading="The answer" text={answer} />
      <Paragraph>Nothing on the project changed.</Paragraph>
    </ChangeOrderShell>
  );
}
