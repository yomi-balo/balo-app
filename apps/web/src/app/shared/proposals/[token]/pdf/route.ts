import { headers } from 'next/headers';
import { z } from 'zod';
import { log } from '@/lib/logging';
import { checkMemoryLimit } from '@/lib/rate-limit/memory-window';
import { trackServerAndFlush, PROJECT_SERVER_EVENTS } from '@/lib/analytics/server';
import {
  contactRequestIp,
  resolveLiveContactLink,
} from '@/lib/proposal-contact/resolve-contact-link';
import {
  clientProposalPdfBytes,
  pdfResponse,
} from '@/lib/project-request/proposal/pdf/client-pdf-response';

// react-pdf + the R2 (S3) client need Node, not Edge.
export const runtime = 'nodejs';
// Per-token content — never statically cached.
export const dynamic = 'force-dynamic';

const tokenSchema = z.string().min(32).max(128);

/**
 * GET the client-facing proposal PDF for a contact's link. The ≥256-bit token is the credential:
 * a per-address throttle comes first, then the token must resolve to a live contact link. Every
 * miss (unknown, lapsed, revoked, a colleague link, no current proposal) answers the same empty
 * 404. It stamps no access: only reading the page counts as opening the link.
 */
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ token: string }> }
): Promise<Response> {
  const { token } = await params;
  const parsed = tokenSchema.safeParse(token);
  if (!parsed.success) {
    return new Response(null, { status: 404 });
  }

  const ip = contactRequestIp(await headers());
  if (!checkMemoryLimit(`shared-proposal-pdf:${ip}`)) {
    return new Response(null, { status: 404 });
  }

  let resolved: Awaited<ReturnType<typeof resolveLiveContactLink>>;
  try {
    resolved = await resolveLiveContactLink(parsed.data);
  } catch (error) {
    log.error('Contact proposal PDF link resolution failed', {
      error: error instanceof Error ? error.message : String(error),
      stack: error instanceof Error ? error.stack : undefined,
    });
    return new Response('Failed to generate proposal PDF', { status: 500 });
  }
  if (resolved === null) {
    return new Response(null, { status: 404 });
  }

  const { link, request, relationship, proposal } = resolved;
  let rendered: Awaited<ReturnType<typeof clientProposalPdfBytes>>;
  try {
    rendered = await clientProposalPdfBytes({ request, relationship, proposal }, null);
  } catch (error) {
    log.error('Contact proposal PDF generation failed', {
      proposalId: proposal.id,
      shareLinkId: link.id,
      error: error instanceof Error ? error.message : String(error),
      stack: error instanceof Error ? error.stack : undefined,
    });
    return new Response('Failed to generate proposal PDF', { status: 500 });
  }

  trackServerAndFlush(PROJECT_SERVER_EVENTS.PROJECT_PROPOSAL_PDF_DOWNLOADED, {
    proposal_id: proposal.id,
    version: proposal.version,
    audience: 'client',
    accepted_copy: rendered.acceptedCopy,
    distinct_id: `share_${link.id}`,
  });

  return pdfResponse(rendered.bytes, request.title, proposal.version);
}
