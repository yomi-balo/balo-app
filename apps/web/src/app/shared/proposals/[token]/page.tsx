import { BaloCard } from '@/components/balo/card/balo-card';
import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { createHash, timingSafeEqual } from 'node:crypto';
import {
  proposalShareLinksRepository,
  proposalsRepository,
  projectRequestsRepository,
  requestExpertRelationshipsRepository,
  partyDomainsRepository,
  usersRepository,
  proposalMilestonesRepository,
  proposalPaymentInstallmentsRepository,
  proposalDocumentsRepository,
  proposalClausesRepository,
} from '@balo/db';
import { maskInviteEmail } from '@balo/shared/parties';
import { landingSchema } from '@/lib/proposal-contact/contact-sign-in-shared';
import { cn } from '@/lib/utils';
import { log } from '@/lib/logging';
import { getCurrentUser } from '@/lib/auth/session';
import { resolveCompanyTaxBasis } from '@/lib/tax/company-tax-basis';
import { formatWholeCurrency } from '@/lib/utils/currency';
import { pricingMethodLabel } from '@/components/balo/project-request/proposal/proposal-summary-cells';
import { taxAmountSuffix } from '@/components/balo/project-request/proposal/proposal-tax-copy';
import { hydrateReviewDoc } from '@/lib/project-request/proposal-audience-view';
import { ProposalDoc } from '@/components/balo/project-request/proposal/proposal-doc';
import { checkMemoryLimit } from '@/lib/rate-limit/memory-window';
import { formatUtcLongDate } from '@/lib/format/local-date';
import { shareDisplayName } from '@/lib/project-request/proposal/share-view-types';
import { ownerIdentityOf } from '@/lib/project-request/proposal/contact-send/owner-identity';
import { reportContactLinkOpen } from '@/lib/project-request/proposal/contact-send/report-contact-open';
import { trackServerAndFlush, PROJECT_SERVER_EVENTS } from '@/lib/analytics/server';
import { LinkNotActive } from './link-not-active';
import { SharedProposalHeader } from './_components/shared-proposal-header';
import { SharedProposalBanner } from './_components/shared-proposal-banner';
import { SharedProposalJoinCta } from './_components/shared-proposal-join-cta';
import { SharedProposalFooter } from './_components/shared-proposal-footer';
import { SharedProposalReveal } from './_components/shared-proposal-reveal';
import { ContactLinkView } from './_components/contact-link-view';
import { ContactLinkLapsed } from './_components/contact-link-lapsed';
import { expertFirstNameOf, type ContactViewSummary } from './_components/contact-copy';

// crypto (token hashing) + Drizzle need Node, not Edge.
export const runtime = 'nodejs';
// Per-token, access-stamping content — never statically cached.
export const dynamic = 'force-dynamic';

// Public magic-link page — deliberately NOT indexed. A neutral title (no proposal
// details) so nothing leaks via the tab / share preview.
export const metadata: Metadata = {
  title: 'Shared proposal — Balo',
  robots: { index: false, follow: false },
};

interface SharedProposalPageProps {
  params: Promise<{ token: string }>;
  searchParams: Promise<{ continue?: string | string[] }>;
}

function sha256Hex(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

/** Best-effort client IP for the per-instance rate limiter (defense-in-depth). */
function clientIp(headerList: Headers): string {
  const forwarded = headerList.get('x-forwarded-for');
  if (forwarded !== null) {
    const first = forwarded.split(',')[0]?.trim();
    if (first !== undefined && first.length > 0) {
      return first;
    }
  }
  return headerList.get('x-real-ip') ?? 'unknown';
}

/** Constant-time equality of two hex strings (belt-and-braces over the DB lookup). */
function hashesMatch(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  return bufA.length === bufB.length && timingSafeEqual(bufA, bufB);
}

/**
 * Who the strip says sent the proposal. A colleague's share names the person at the client
 * company; the contact's own link comes from a Balo staffer (the link's creator), so it names
 * them "@ Balo", never the client company, whose people did not send it.
 */
function provenanceLineOf(
  isContactLink: boolean,
  sender: Awaited<ReturnType<typeof usersRepository.findById>>,
  clientCompany: string
): string {
  if (isContactLink) {
    return sender === undefined
      ? 'Balo sent you this proposal'
      : `${ownerIdentityOf(sender).name} @ Balo sent you this proposal`;
  }
  const sharerName = sender === undefined ? 'a colleague' : shareDisplayName(sender);
  return `Shared with you by ${sharerName} at ${clientCompany}`;
}

/**
 * What the page shows when the presented token is not live. A lapsed contact link offers a fresh
 * one to its bound address; every other miss reads the same generic card, so nothing about the
 * token's state leaks. A failed lookup degrades to the generic card.
 */
async function inactiveView(tokenHash: string, token: string): Promise<React.JSX.Element> {
  try {
    const refreshable = await proposalShareLinksRepository.findRefreshableContactLink(tokenHash);
    if (refreshable !== undefined) {
      return (
        <ContactLinkLapsed
          token={token}
          maskedEmail={maskInviteEmail(refreshable.recipientEmail)}
        />
      );
    }
  } catch (error) {
    log.error('Shared proposal lapsed-link lookup failed', {
      tokenHashPrefix: tokenHash.slice(0, 8),
      error: error instanceof Error ? error.message : String(error),
      stack: error instanceof Error ? error.stack : undefined,
    });
  }
  return <LinkNotActive />;
}

/**
 * Join CTA gate (ADR-1031): the recipient's domain must match the client company's active party
 * domain, and the proposal must not be withdrawn. The contact's own link never shows it: they
 * sign in to act, which claims the company.
 */
async function joinCtaGate(input: {
  isContactLink: boolean;
  recipientEmail: string;
  withdrawn: boolean;
  companyId: string;
}): Promise<boolean> {
  if (input.isContactLink || input.withdrawn) return false;
  const domain = input.recipientEmail.split('@')[1];
  if (domain === undefined || domain.length === 0) return false;
  const partyDomain = await partyDomainsRepository.findActiveByDomain(domain);
  return partyDomain?.partyType === 'company' && partyDomain.partyId === input.companyId;
}

interface ContactSummaryInput {
  token: string;
  doc: ReturnType<typeof hydrateReviewDoc>;
  status: string;
  companyName: string;
  recipientEmail: string;
  recipientFirstName: string | null;
  sharer: Awaited<ReturnType<typeof usersRepository.findById>>;
}

/** The serialisable facts the contact view's actions and dialogs word themselves from. */
function contactSummaryOf(input: ContactSummaryInput): ContactViewSummary {
  const { doc, sharer } = input;
  const owner = sharer === undefined ? null : ownerIdentityOf(sharer);
  const price = formatWholeCurrency(doc.priceCents, doc.currency);
  const estimate = doc.pricingMethod === 'tm' ? ' est.' : '';
  return {
    token: input.token,
    version: doc.version,
    status: input.status,
    expertName: doc.expert.name,
    expertFirstName: expertFirstNameOf(doc.expert.name),
    expertOrg: doc.expert.company,
    additionalTermCount: doc.additionalTerms.length,
    totalLabel: `${price}${estimate}${taxAmountSuffix(doc)}`,
    pricingLabel: pricingMethodLabel(doc.pricingMethod),
    companyName: input.companyName,
    recipientEmail: input.recipientEmail,
    baloContactName: owner?.name ?? null,
    baloContactFirstName: owner?.firstName ?? null,
    contactFirstName: input.recipientFirstName,
  };
}

/**
 * The public, no-auth, noindex shared-proposal view (BAL-386, Surface 2). Resolves a
 * live link by SHA-256 hash of the presented token, renders the LIVE current
 * client-priced proposal read-only (BAL-357 serializer + existing {@link ProposalDoc}),
 * honours accepted/withdrawn state banners, and shows a Join CTA only on a client-domain
 * match. EVERY inactive outcome (miss / expired / revoked / deleted / rate-limited)
 * collapses to the single generic {@link LinkNotActive} card — no leak, no differentiation.
 */
export default async function SharedProposalPage({
  params,
  searchParams,
}: Readonly<SharedProposalPageProps>): Promise<React.JSX.Element> {
  const { token } = await params;
  const { continue: continueParam } = await searchParams;
  const continued = landingSchema.safeParse(continueParam);
  const headerList = await headers();

  // Defense-in-depth throttle. The real control is the ≥256-bit token; on limit we
  // render the same leak-free page (never a 429 or throttle detail).
  if (!checkMemoryLimit(`shared-proposal:${clientIp(headerList)}`)) {
    return <LinkNotActive />;
  }

  const tokenHash = sha256Hex(token);
  const row = await proposalShareLinksRepository.findLiveByTokenHash(tokenHash);
  if (row === undefined || !hashesMatch(tokenHash, row.tokenHash)) {
    log.info('Shared proposal link not active', { tokenHashPrefix: tokenHash.slice(0, 8) });
    return row === undefined ? inactiveView(tokenHash, token) : <LinkNotActive />;
  }

  const proposal = await proposalsRepository.findCurrentByRelationship(row.relationshipId);
  if (proposal === undefined || proposal.status === 'draft') {
    return <LinkNotActive />;
  }

  const relationshipRow = await requestExpertRelationshipsRepository.findById(row.relationshipId);
  if (relationshipRow === undefined) {
    return <LinkNotActive />;
  }
  const request = await projectRequestsRepository.findByIdWithRelations(
    relationshipRow.projectRequestId
  );
  if (!request) {
    return <LinkNotActive />;
  }
  const relationship = request.relationships.find((r) => r.id === row.relationshipId);
  if (relationship === undefined) {
    return <LinkNotActive />;
  }

  // Stamp the access ONLY after every render-required lookup has resolved — all the
  // LinkNotActive bail-outs above are now behind us, so a data anomaly on an
  // otherwise-renderable proposal can no longer inflate `access_count` / consume
  // `firstOpen` while PROPOSAL_SHARE_OPENED never fires (which would make a later real
  // open falsely report first_open:false). First-open is the NEW count the atomic increment
  // returns (=== 1), so of two concurrent opens exactly one sees it; the emit below always
  // pairs with this stamp.
  const accessCount = await proposalShareLinksRepository.recordAccess(row.id);
  const firstOpen = accessCount === 1;
  reportContactLinkOpen({ link: row, accessCount, request });

  const [milestones, installments, documents, clauses, sharer, expertOrgName, viewer, taxBasis] =
    await Promise.all([
      proposalMilestonesRepository.listByProposal(proposal.id),
      proposalPaymentInstallmentsRepository.listByProposal(proposal.id),
      proposalDocumentsRepository.listByProposal(proposal.id),
      proposalClausesRepository.listByProposal(proposal.id),
      usersRepository.findById(row.createdByUserId),
      proposalsRepository.findExpertOrgName(proposal.id),
      getCurrentUser(),
      resolveCompanyTaxBasis(request.companyId),
    ]);

  const doc = hydrateReviewDoc(proposal, relationship, {
    audience: 'client',
    taxBasis,
    milestones,
    installments,
    documents,
    clauses,
    clientCompanyName: request.company?.name ?? 'the client',
  });
  const clientCompany = request.company?.name ?? 'their team';
  const provenance = provenanceLineOf(row.isContactLink, sharer, clientCompany);

  const showJoinCta = await joinCtaGate({
    isContactLink: row.isContactLink,
    recipientEmail: row.recipientEmail,
    withdrawn: proposal.status === 'withdrawn',
    companyId: request.companyId,
  });

  trackServerAndFlush(PROJECT_SERVER_EVENTS.PROPOSAL_SHARE_OPENED, {
    share_link_id: row.id,
    first_open: firstOpen,
    distinct_id: `share_${row.id}`,
  });
  log.info('Shared proposal opened', { shareLinkId: row.id, firstOpen });

  if (row.isContactLink) {
    return (
      <ContactLinkView
        summary={contactSummaryOf({
          token,
          doc,
          status: proposal.status,
          companyName: clientCompany,
          recipientEmail: row.recipientEmail,
          recipientFirstName: row.recipientFirstName,
          sharer,
        })}
        viewer={viewer}
        continueLanding={continued.success ? continued.data : null}
        companyId={request.companyId}
        requestId={request.id}
        relationshipId={relationship.id}
        doc={doc}
        provenance={provenance}
        expiresOn={formatUtcLongDate(row.expiresAt)}
        acceptedOnIso={proposal.acceptedAt === null ? null : proposal.acceptedAt.toISOString()}
        expertOrgName={expertOrgName ?? null}
      />
    );
  }

  const isWithdrawn = proposal.status === 'withdrawn';

  return (
    <BaloCard className="overflow-hidden">
      <SharedProposalReveal index={0}>
        <SharedProposalHeader provenance={provenance} />
        <SharedProposalBanner
          status={proposal.status}
          clientCompany={clientCompany}
          expertOrg={expertOrgName ?? 'the expert'}
          acceptedOnIso={proposal.acceptedAt === null ? null : proposal.acceptedAt.toISOString()}
        />
      </SharedProposalReveal>
      <SharedProposalReveal index={1} className={cn('p-5 sm:p-6', isWithdrawn && 'opacity-75')}>
        <ProposalDoc
          doc={doc}
          termsViewer={{ surface: 'shared', lens: 'anonymous' }}
          showSummaryCells
        />
        {showJoinCta && <SharedProposalJoinCta clientCompany={clientCompany} />}
      </SharedProposalReveal>
      <SharedProposalReveal index={2}>
        <SharedProposalFooter
          version={proposal.version}
          expiresOn={formatUtcLongDate(row.expiresAt)}
        />
      </SharedProposalReveal>
    </BaloCard>
  );
}
