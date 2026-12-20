import {
  billingConfigRepository,
  companiesRepository,
  companyBillingRepository,
  taxDocumentsRepository,
  type TaxDocument,
} from '@balo/db';
import { TAX_SERVER_EVENTS, trackServer } from '@balo/analytics/server';
import { createLogger } from '@balo/shared/logging';
import type { TaxDocumentBuyerSnapshot, TaxDocumentSellerSnapshot } from '@balo/shared/tax';
import { buildJobId, getQueue } from '../../lib/queue.js';

const log = createLogger('tax-document-issue');

export const TAX_DOCUMENT_ISSUE_QUEUE = 'tax-document-issue';

/**
 * Where one issuance attempt ended. `blocked_seller_details` is the fail-closed outcome: the
 * billing company has no legal name or tax number, so nothing is numbered and the document stays
 * pending until the details are filled in.
 */
export type IssueTaxDocumentOutcome =
  | 'issued'
  | 'already_issued'
  | 'waiting_on_original'
  | 'blocked_seller_details'
  | 'not_found';

/** The billing company's code, carried on a blocked outcome so the sweep can name it. */
export interface IssueTaxDocumentResult {
  outcome: IssueTaxDocumentOutcome;
  billingEntityCode: string | null;
}

function isBlank(value: string | null | undefined): boolean {
  return value === null || value === undefined || value.trim() === '';
}

function errorFields(error: unknown): { error: string; stack: string | undefined } {
  return {
    error: error instanceof Error ? error.message : String(error),
    stack: error instanceof Error ? error.stack : undefined,
  };
}

/** The buyer as it is frozen on the document: the billing legal name, else the company name. */
async function loadBuyer(companyId: string): Promise<TaxDocumentBuyerSnapshot> {
  const [company, billing] = await Promise.all([
    companiesRepository.findById(companyId),
    companyBillingRepository.findByCompanyId(companyId),
  ]);
  const legalName = billing?.legalName.trim() || company?.name.trim();
  if (!legalName) {
    throw new Error(`company ${companyId} has no legal name or company name to bill`);
  }
  const taxId = billing?.taxId?.trim();
  return { legalName, taxNumber: taxId ? taxId : null };
}

/** A note waits for the invoice it adjusts: it never takes a number ahead of it. */
async function isWaitingOnOriginal(document: TaxDocument): Promise<boolean> {
  if (document.originalTaxDocumentId === null) {
    return false;
  }
  const original = await taxDocumentsRepository.findById(document.originalTaxDocumentId);
  return (original?.issuedAt ?? null) === null;
}

/**
 * Give one pending tax document its gapless number and freeze its parties. Safe to call any
 * number of times for the same document, and from the one-off job and the sweep at once: the
 * repository locks the row, so only one caller numbers it.
 *
 * Throws only on an infrastructure fault (the caller retries); every business refusal is an
 * outcome.
 */
export async function issueTaxDocument(documentId: string): Promise<IssueTaxDocumentResult> {
  const document = await taxDocumentsRepository.findById(documentId);
  if (document === undefined) {
    return { outcome: 'not_found', billingEntityCode: null };
  }
  if (document.issuedAt !== null) {
    return { outcome: 'already_issued', billingEntityCode: null };
  }
  if (await isWaitingOnOriginal(document)) {
    return { outcome: 'waiting_on_original', billingEntityCode: null };
  }

  const { entities } = await billingConfigRepository.loadConfig();
  const entity = entities.find((candidate) => candidate.id === document.billingEntityId);
  if (entity === undefined) {
    throw new Error(
      `tax document ${documentId}: billing entity ${document.billingEntityId} missing`
    );
  }
  if (isBlank(entity.legalName) || isBlank(entity.taxNumber)) {
    return { outcome: 'blocked_seller_details', billingEntityCode: entity.code };
  }

  const seller: TaxDocumentSellerSnapshot = {
    displayName: entity.displayName,
    legalName: entity.legalName?.trim() ?? '',
    taxNumber: entity.taxNumber?.trim() ?? '',
    address: isBlank(entity.address) ? null : (entity.address?.trim() ?? null),
  };
  const buyer = await loadBuyer(document.companyId);

  const issued = await taxDocumentsRepository.issue({
    documentId,
    seller,
    buyer,
    issuedAt: new Date(),
  });
  if (issued === null) {
    // Lost a race to another issuer, or the original is still pending: re-read to say which.
    const current = await taxDocumentsRepository.findById(documentId);
    return {
      outcome: current?.issuedAt === null ? 'waiting_on_original' : 'already_issued',
      billingEntityCode: entity.code,
    };
  }

  trackServer(TAX_SERVER_EVENTS.TAX_DOCUMENT_ISSUED, {
    kind: issued.kind,
    billing_entity: entity.code,
    company_id: issued.companyId,
    distinct_id: issued.companyId,
  });
  log.info(
    { documentId, number: issued.number, kind: issued.kind, billingEntity: entity.code },
    'Tax document issued'
  );
  return { outcome: 'issued', billingEntityCode: entity.code };
}

/**
 * Queue the issuance of one pending document. NEVER THROWS: it runs after the webhook
 * transaction has committed, and a Redis hiccup there must not fail the webhook. A missed
 * enqueue is recovered by the sweep, which retries every pending document every ten minutes.
 */
export async function enqueueTaxDocumentIssue(documentId: string): Promise<void> {
  try {
    await getQueue(TAX_DOCUMENT_ISSUE_QUEUE).add(
      'issue',
      { documentId },
      {
        jobId: buildJobId(TAX_DOCUMENT_ISSUE_QUEUE, documentId),
        attempts: 5,
        backoff: { type: 'exponential', delay: 30_000 },
        removeOnComplete: { count: 1000 },
        removeOnFail: { count: 5000 },
      }
    );
  } catch (error) {
    log.error(
      { documentId, ...errorFields(error) },
      'Failed to enqueue tax document issuance — the sweep will retry'
    );
  }
}
