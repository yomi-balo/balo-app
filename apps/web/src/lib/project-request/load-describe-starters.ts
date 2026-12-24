import 'server-only';

import { referenceDataRepository, requestStartersRepository } from '@balo/db';
import {
  REQUEST_STARTER_SLOTS,
  isPinActive,
  pinZoneDay,
  resolveShownStarters,
} from '@balo/shared/project-requests';
import { log } from '@/lib/logging';
import { FALLBACK_DESCRIBE_STARTERS, type DescribeStarter } from './describe-starters';

export interface DescribeStartersResult {
  starters: DescribeStarter[];
  /** `fallback` when the DB read failed or fewer than four starters are live. */
  source: 'db' | 'fallback';
}

function fallback(): DescribeStartersResult {
  return { starters: [...FALLBACK_DESCRIBE_STARTERS], source: 'fallback' };
}

/**
 * The starters the Describe step shows today: live ones only (a suggested, hidden or merged starter
 * never reaches a client), pins active in Sydney today first, then staff order, at most four.
 * `resolveShownStarters` is the one definition of that order.
 *
 * Never throws. Fewer than four live (a fresh dev DB) or any failure returns the seed four, so the
 * step always has a full grid.
 */
export async function loadDescribeStarters(): Promise<DescribeStartersResult> {
  try {
    const vertical = await referenceDataRepository.getSalesforceVertical();
    const live = await requestStartersRepository.listLiveForVertical(vertical.id);
    const day = pinZoneDay(new Date());
    const shown = resolveShownStarters(live, day);
    if (shown.length < REQUEST_STARTER_SLOTS) {
      log.warn('Fewer live request starters than slots; using the fallback', {
        liveCount: live.length,
      });
      return fallback();
    }
    return {
      starters: shown.map((row) => ({
        id: row.id,
        label: row.label,
        text: row.text,
        isPinned: isPinActive(row.pin, day),
      })),
      source: 'db',
    };
  } catch (error) {
    log.error('Describe starters load failed', {
      error: error instanceof Error ? error.message : String(error),
      stack: error instanceof Error ? error.stack : undefined,
    });
    return fallback();
  }
}
