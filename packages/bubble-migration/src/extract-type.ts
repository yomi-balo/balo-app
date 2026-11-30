import { ExtractError, type LandedRecord, type LandingStore, type TypeEntry } from './contract';
import {
  BubbleHttpError,
  isNotExposedStatus,
  type BubblePage,
  type BubbleResult,
  type CreatedWindow,
  type DataClient,
} from './data-client';
import type { InventoryType } from './inventory';
import { assertNoNul, redactPayload } from './redact';

/** Windows larger than this are halved so no search reaches Bubble's 50,000-row cursor ceiling. */
export const WINDOW_SPLIT_THRESHOLD = 45_000;

export interface ExtractContext {
  runId: string;
  upperBound: Date;
  client: DataClient;
  store: LandingStore;
  out(text: string): void;
}

function toLandedRecord(result: BubbleResult, payload: Record<string, unknown>): LandedRecord {
  const modified = result['Modified Date'];
  return {
    bubbleId: result._id,
    createdDate: new Date(result['Created Date']),
    modifiedDate: modified === undefined ? null : new Date(modified),
    payload,
  };
}

async function writePage(
  type: InventoryType,
  page: BubblePage,
  ctx: ExtractContext
): Promise<void> {
  const rows = page.results.map((result) => {
    const payload = redactPayload(result, type.redactedFields);
    assertNoNul(type.key, payload);
    return toLandedRecord(result, payload);
  });
  if (rows.length > 0) await ctx.store.upsertRecords(ctx.runId, type.key, rows);
}

async function pageRemaining(
  type: InventoryType,
  window: CreatedWindow,
  first: BubblePage,
  ctx: ExtractContext
): Promise<void> {
  async function step(page: BubblePage, cursor: number): Promise<void> {
    await writePage(type, page, ctx);
    if (page.remaining === 0) return;
    if (page.count === 0) throw new ExtractError(`${type.key}: paging stalled`);
    const nextCursor = cursor + page.count;
    await step(await ctx.client.fetchPage(type.key, window, nextCursor), nextCursor);
  }
  await step(first, 0);
}

async function splitWindow(
  type: InventoryType,
  window: CreatedWindow,
  first: BubblePage,
  ctx: ExtractContext
): Promise<void> {
  const total = first.count + first.remaining;
  const firstResult = first.results[0];
  const start = window.from ?? (firstResult && new Date(firstResult['Created Date']));
  if (!start) throw new ExtractError(`${type.key}: paging stalled`);
  const width = window.to.getTime() - start.getTime();
  if (width <= 1) throw new ExtractError(`${type.key}: window cannot be split below 1 ms`);
  ctx.out(`${type.key}: split window (${total} rows)\n`);
  const mid = new Date(start.getTime() + Math.floor(width / 2));
  const lower: CreatedWindow = { from: start, to: mid };
  const upper: CreatedWindow = { from: mid, to: window.to };
  await drain(type, lower, await ctx.client.fetchPage(type.key, lower, 0), ctx);
  await drain(type, upper, await ctx.client.fetchPage(type.key, upper, 0), ctx);
}

async function drain(
  type: InventoryType,
  window: CreatedWindow,
  first: BubblePage,
  ctx: ExtractContext
): Promise<void> {
  if (first.count + first.remaining > WINDOW_SPLIT_THRESHOLD) {
    await splitWindow(type, window, first, ctx);
    return;
  }
  await pageRemaining(type, window, first, ctx);
}

async function fetchFirstPage(
  type: InventoryType,
  window: CreatedWindow,
  ctx: ExtractContext
): Promise<BubblePage | 'not_exposed'> {
  try {
    return await ctx.client.fetchPage(type.key, window, 0);
  } catch (error) {
    if (error instanceof BubbleHttpError && isNotExposedStatus(error.status)) return 'not_exposed';
    throw error;
  }
}

/**
 * Lands every row of one type created before `ctx.upperBound`. Errors other than "not exposed on
 * the first request" propagate to the caller; a count mismatch is reported as `failed`.
 */
export async function extractType(type: InventoryType, ctx: ExtractContext): Promise<TypeEntry> {
  const window: CreatedWindow = { from: null, to: ctx.upperBound };
  const first = await fetchFirstPage(type, window, ctx);
  if (first === 'not_exposed') return { status: 'not_exposed' };
  const apiTotal = first.count + first.remaining;
  await drain(type, window, first, ctx);
  const landed = await ctx.store.countRecords(ctx.runId, type.key);
  return { status: landed === apiTotal ? 'complete' : 'failed', apiTotal, landed };
}
