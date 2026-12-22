import 'server-only';

import { revalidatePath } from 'next/cache';
import { log } from '@/lib/logging';
import { SAVE_FAILED_ERROR } from '../../../_lib/staff-action-copy';
import { trackServerAndFlush, ADMIN_COMPANY_SERVER_EVENTS } from '@/lib/analytics/server';
import type {
  CompanyDetailsActionResult,
  CompanyDetailsFailureCode,
} from '../../_lib/company-details-types';

// ── Copy ───────────────────────────────────────────────────────────────────────────────

export const INVALID_REQUEST = "That request wasn't valid. Refresh and try again.";
export { SAVE_FAILED_ERROR };
export const INDUSTRY_UNAVAILABLE_ERROR = "That industry isn't available any more. Pick another.";
export const COMPANY_GONE_ERROR = "We couldn't find that company. It may have been removed.";

export const personalWorkspaceError = (companyName: string): string =>
  `${companyName} is a personal workspace, so its name never appears on reviews.`;

// ── Result builders ────────────────────────────────────────────────────────────────────

export function denied(error: string): CompanyDetailsActionResult {
  return { success: false, error, code: 'denied' };
}

export function failure(
  error: string,
  code?: Exclude<CompanyDetailsFailureCode, 'denied'>
): CompanyDetailsActionResult {
  return code === undefined ? { success: false, error } : { success: false, error, code };
}

export function saveFailed(
  message: string,
  context: Record<string, unknown>,
  error: unknown
): CompanyDetailsActionResult {
  log.error(message, {
    ...context,
    error: error instanceof Error ? error.message : String(error),
    stack: error instanceof Error ? error.stack : undefined,
  });
  return failure(SAVE_FAILED_ERROR);
}

// ── Post-commit side effects ───────────────────────────────────────────────────────────

export type CompanyDetailsChange =
  | { kind: 'industry'; actorUserId: string; companyId: string; cleared: boolean }
  | { kind: 'review_name'; actorUserId: string; companyId: string; hidden: boolean }
  | {
      kind: 'delivered_to_australia';
      actorUserId: string;
      companyId: string;
      deliveredToAustralia: boolean;
    };

/** What differs between kinds; the steps around it are the same for all of them. */
interface ChangeSideEffects {
  logMessage: string;
  logFields: Record<string, boolean>;
  track: () => void;
}

function describeChange(change: CompanyDetailsChange): ChangeSideEffects {
  const distinct_id = change.actorUserId;
  switch (change.kind) {
    case 'industry':
      return {
        logMessage: 'Company industry set by staff',
        logFields: { cleared: change.cleared },
        track: () =>
          trackServerAndFlush(ADMIN_COMPANY_SERVER_EVENTS.INDUSTRY_SET, {
            cleared: change.cleared,
            distinct_id,
          }),
      };
    case 'review_name':
      return {
        logMessage: 'Company review-name visibility changed by staff',
        logFields: { hidden: change.hidden },
        track: () =>
          trackServerAndFlush(ADMIN_COMPANY_SERVER_EVENTS.REVIEW_NAME_TOGGLED, {
            hidden: change.hidden,
            distinct_id,
          }),
      };
    case 'delivered_to_australia':
      return {
        logMessage: 'Company team-in-Australia flag set by staff',
        logFields: { deliveredToAustralia: change.deliveredToAustralia },
        track: () =>
          trackServerAndFlush(ADMIN_COMPANY_SERVER_EVENTS.TEAM_IN_AUSTRALIA_SET, {
            delivered_to_australia: change.deliveredToAustralia,
            distinct_id,
          }),
      };
    default:
      return change satisfies never;
  }
}

function sideEffectSteps(change: CompanyDetailsChange): Array<[string, () => void]> {
  const { logMessage, logFields, track } = describeChange(change);
  const { companyId, actorUserId } = change;
  return [
    ['log', () => log.info(logMessage, { companyId, actorUserId, ...logFields })],
    ['analytics', track],
    ['revalidate', () => revalidatePath(`/admin/companies/${companyId}`)],
  ];
}

/**
 * Everything that follows a COMMITTED staff write: business log, analytics, revalidation. Never
 * throws — the write already happened, so a failure here must not be reported back as "nothing
 * was changed".
 */
export function afterCompanyDetailsChange(change: CompanyDetailsChange): void {
  for (const [step, run] of sideEffectSteps(change)) {
    try {
      run();
    } catch (error) {
      log.error('A post-commit step failed after a staff company-details change', {
        kind: change.kind,
        step,
        actorUserId: change.actorUserId,
        error: error instanceof Error ? error.message : String(error),
        stack: error instanceof Error ? error.stack : undefined,
      });
    }
  }
}
