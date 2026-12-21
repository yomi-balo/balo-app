import 'server-only';

import { GetObjectCommand, PutObjectCommand } from '@aws-sdk/client-s3';
import { r2Client, R2_BUCKET } from '@/lib/storage/r2';
import { isR2NotFoundError } from '@/lib/storage/r2-error-log';

/**
 * R2 read-through cache for issued tax documents (BAL-714). The rendered PDF is derived from an
 * issued `tax_documents` row, whose number, amounts and party snapshots never change after
 * issue, so the object is immutable: it is written once (`ifAbsent`) and never re-rendered.
 *
 * Bytes are streamed through the authorised download route, never via `R2_PUBLIC_URL` — a tax
 * invoice names a company and its tax number.
 */

/** Key prefix every cached tax document PDF lives under. */
export const TAX_DOCUMENT_PDF_PREFIX = 'tax-documents/';

/** Deterministic key: `tax-documents/{id}/{number}.pdf`. The number is part of the key. */
export function taxDocumentPdfKey(documentId: string, number: string): string {
  return `${TAX_DOCUMENT_PDF_PREFIX}${documentId}/${number}.pdf`;
}

/**
 * Read a cached tax document PDF. Returns the bytes on a hit and `null` on a genuine miss.
 * A key outside the tax-document space is treated as a miss. Any other error rethrows so the
 * caller can choose to re-render rather than mask an outage as a miss.
 */
export async function getTaxDocumentPdfFromR2(key: string): Promise<Uint8Array | null> {
  if (!key.startsWith(TAX_DOCUMENT_PDF_PREFIX)) {
    return null;
  }
  try {
    const result = await r2Client.send(new GetObjectCommand({ Bucket: R2_BUCKET, Key: key }));
    if (result.Body === undefined) {
      return null;
    }
    return await result.Body.transformToByteArray();
  } catch (error) {
    if (isR2NotFoundError(error)) {
      return null;
    }
    throw error;
  }
}

/**
 * Write a rendered tax document PDF. Always conditional (`If-None-Match: *`): an issued
 * document's PDF is never overwritten. Prefix-guarded. A refusal because the object already
 * exists surfaces as an error that `isPreconditionFailedError` (`./proposal-pdf`) recognises.
 */
export async function putTaxDocumentPdfToR2(key: string, body: Uint8Array): Promise<void> {
  if (!key.startsWith(TAX_DOCUMENT_PDF_PREFIX)) {
    throw new Error(`Refusing to write key outside tax document PDF space: ${key}`);
  }
  await r2Client.send(
    new PutObjectCommand({
      Bucket: R2_BUCKET,
      Key: key,
      Body: body,
      ContentType: 'application/pdf',
      IfNoneMatch: '*',
    })
  );
}
