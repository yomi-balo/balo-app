import 'server-only';

import { log } from '@/lib/logging';
import {
  getProposalPdfFromR2,
  putProposalPdfToR2,
  proposalPdfKey,
} from '@/lib/storage/proposal-pdf';
import {
  freezeAcceptedProposalPdf,
  generateClientProposalPdf,
  proposalPdfFileName,
  type ClientPdfTarget,
} from '@/lib/project-request/proposal/pdf/ensure-client-pdf';

function errorFields(error: unknown): { error: string; stack: string | undefined } {
  return {
    error: error instanceof Error ? error.message : String(error),
    stack: error instanceof Error ? error.stack : undefined,
  };
}

/**
 * Read-through cache: return the stored bytes on a hit; otherwise generate,
 * best-effort upload (failure is logged, never blocks the response), and return
 * the freshly-rendered bytes. A non-not-found cache READ error is a transient
 * blip — log + regenerate rather than 500.
 */
async function resolveCachedBytes(
  target: ClientPdfTarget,
  key: string,
  actorUserId: string | null
): Promise<Uint8Array> {
  const { proposal, relationship } = target;
  let cached: Uint8Array | null = null;
  try {
    cached = await getProposalPdfFromR2(key);
  } catch (error) {
    log.warn('Proposal client PDF cache read failed; regenerating', {
      proposalId: proposal.id,
      key,
      ...errorFields(error),
    });
  }
  if (cached !== null) {
    return cached;
  }

  const generated = await generateClientProposalPdf(target);
  log.info('Proposal client PDF generated', {
    proposalId: proposal.id,
    relationshipId: relationship.id,
    version: proposal.version,
    audience: 'client',
    userId: actorUserId,
  });
  try {
    await putProposalPdfToR2(key, generated);
  } catch (error) {
    log.error('Proposal client PDF upload to R2 failed', {
      proposalId: proposal.id,
      key,
      ...errorFields(error),
    });
  }
  return generated;
}

/**
 * The client-facing PDF bytes for a proposal the caller has already authorised. An `accepted`
 * proposal serves its frozen copy (BAL-668, written once and never re-rendered); every other
 * status uses the versioned read-through cache. `actorUserId` is the signed-in downloader, or
 * null for a contact reading through their link; it only labels the log line.
 */
export async function clientProposalPdfBytes(
  target: ClientPdfTarget,
  actorUserId: string | null
): Promise<{ bytes: Uint8Array; acceptedCopy: boolean }> {
  const { proposal } = target;
  if (proposal.status === 'accepted') {
    const frozen = await freezeAcceptedProposalPdf(target);
    return { bytes: frozen.bytes, acceptedCopy: true };
  }
  const bytes = await resolveCachedBytes(target, proposalPdfKey(proposal.id), actorUserId);
  return { bytes, acceptedCopy: false };
}

/** The `application/pdf` attachment response for a proposal's bytes. */
export function pdfResponse(body: Uint8Array, title: string, version: number): Response {
  // Copy into a fresh ArrayBuffer-backed view so the bytes satisfy `BodyInit`
  // (a Node Buffer / R2 `Uint8Array<ArrayBufferLike>` is not directly assignable).
  const bytes = new Uint8Array(body);
  return new Response(bytes, {
    status: 200,
    headers: {
      'Content-Type': 'application/pdf',
      'Content-Disposition': `attachment; filename="${proposalPdfFileName(title, version)}"`,
      'Content-Length': String(bytes.byteLength),
      // Authorized private content — never shared/proxy-cached; R2 is the server cache.
      'Cache-Control': 'private, no-store',
    },
  });
}
