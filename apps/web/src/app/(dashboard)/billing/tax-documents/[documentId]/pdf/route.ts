import { z } from 'zod';
import { billingConfigRepository, taxDocumentsRepository } from '@balo/db';
import { getCurrentUser } from '@/lib/auth/session';
import { CAPABILITIES, hasCapability } from '@/lib/authz';
import { log } from '@/lib/logging';
import { renderTaxDocumentPdfToBuffer } from '@/lib/tax/pdf/tax-document-pdf-document';
import { buildTaxDocumentPdfView } from '@/lib/tax/pdf/tax-document-pdf-view';
import { isPreconditionFailedError } from '@/lib/storage/proposal-pdf';
import {
  getTaxDocumentPdfFromR2,
  putTaxDocumentPdfToR2,
  taxDocumentPdfKey,
} from '@/lib/storage/tax-document-pdf';

// react-pdf needs Node, not Edge.
export const runtime = 'nodejs';
// Authorised, per-viewer content — never statically cached.
export const dynamic = 'force-dynamic';

const uuidParam = z.string().uuid();

/** Where a still-pending document sends the reader: the history list says it is being prepared. */
const HISTORY_PATH = '/settings/billing#billing-history';

function errorFields(error: unknown): { error: string; stack: string | undefined } {
  return {
    error: error instanceof Error ? error.message : String(error),
    stack: error instanceof Error ? error.stack : undefined,
  };
}

function pdfResponse(bytes: Uint8Array, number: string): Response {
  return new Response(new Uint8Array(bytes), {
    status: 200,
    headers: {
      'Content-Type': 'application/pdf',
      'Content-Disposition': `attachment; filename="Balo-${number}.pdf"`,
      'Content-Length': String(bytes.byteLength),
      'Cache-Control': 'private, no-store',
    },
  });
}

/**
 * BAL-714 — download an issued tax invoice or adjustment note.
 *
 * Gated on the `MANAGE_BILLING` membership capability of the DOCUMENT'S OWN company, read from
 * the row, never from the caller's active workspace: a caller who cannot manage that company's
 * billing sees the same 404 as a missing document, so nothing leaks about which ids exist. `401`
 * rather than a redirect, because an `<a download>` must not receive a login page.
 *
 * A pending document (no number yet) redirects to the history list, which says it is being
 * prepared. An issued one is served from R2 when cached; otherwise it is rendered from the
 * frozen row, cached (non-fatal on failure) and served.
 */
export async function GET(
  _request: Request,
  ctx: { params: Promise<{ documentId: string }> }
): Promise<Response> {
  const { documentId } = await ctx.params;
  if (!uuidParam.safeParse(documentId).success) {
    return new Response(null, { status: 404 });
  }

  const user = await getCurrentUser();
  if (!user) {
    return new Response(null, { status: 401 });
  }

  const document = await taxDocumentsRepository.findById(documentId);
  if (document === undefined) {
    return new Response(null, { status: 404 });
  }
  const canDownload = await hasCapability(user, CAPABILITIES.MANAGE_BILLING, {
    companyId: document.companyId,
  });
  if (!canDownload) {
    return new Response(null, { status: 404 });
  }

  if (document.number === null) {
    return new Response(null, { status: 303, headers: { Location: HISTORY_PATH } });
  }

  const key = taxDocumentPdfKey(document.id, document.number);
  let cached: Uint8Array | null = null;
  try {
    cached = await getTaxDocumentPdfFromR2(key);
  } catch (error) {
    log.warn('Tax document PDF cache read failed; rendering instead', {
      documentId,
      ...errorFields(error),
    });
  }
  if (cached !== null) {
    return pdfResponse(cached, document.number);
  }

  let body: Uint8Array;
  try {
    const [config, original] = await Promise.all([
      billingConfigRepository.loadConfig(),
      document.originalTaxDocumentId === null
        ? Promise.resolve(undefined)
        : taxDocumentsRepository.findById(document.originalTaxDocumentId),
    ]);
    const entity = config.entities.find((candidate) => candidate.id === document.billingEntityId);
    if (entity === undefined) {
      throw new Error(`billing entity ${document.billingEntityId} not found`);
    }
    const view = buildTaxDocumentPdfView({
      document,
      entityCode: entity.code,
      originalNumber: original?.number ?? null,
    });
    body = await renderTaxDocumentPdfToBuffer({ view });
  } catch (error) {
    log.error('Tax document PDF render failed', { documentId, ...errorFields(error) });
    return new Response(null, { status: 500 });
  }

  // The cache is best effort: a failure here never fails the download. A refused conditional
  // write means another request cached the identical bytes first, which is the goal.
  try {
    try {
      await putTaxDocumentPdfToR2(key, body);
    } catch (error) {
      if (!isPreconditionFailedError(error)) {
        throw error;
      }
    }
    await taxDocumentsRepository.recordPdfStorageKey(document.id, key);
  } catch (error) {
    log.warn('Tax document PDF cache write failed', { documentId, ...errorFields(error) });
  }

  return pdfResponse(body, document.number);
}
