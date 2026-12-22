import { capCaseTitle } from '../engagements/case-closed';
import type { ExpertBookableOnCasePayload } from '../notifications';

/** A case whose client is waiting on an expert who just became bookable. */
export interface BookableNoticeCandidate {
  readonly engagementId: string;
  readonly recipientId: string;
  readonly caseTitle: string;
  readonly reason: ExpertBookableOnCasePayload['reason'];
}

export interface BookableNoticeAnalytics {
  readonly reason: ExpertBookableOnCasePayload['reason'];
  readonly case_count: number;
}

export interface BookableNoticePlan {
  readonly payloads: ExpertBookableOnCasePayload[];
  /** One entry per reason that has at least one case, in first-seen order. */
  readonly analytics: BookableNoticeAnalytics[];
}

const FALLBACK_EXPERT_FIRST_NAME = 'Your expert';

/**
 * Turns the waiting-client candidates for an expert that just became bookable into one notice
 * payload per case plus the per-reason counts the analytics event reports. Pure: `mintId` supplies
 * each payload's `correlationId`, so the caller owns id generation and dedup.
 */
export function planBookableNotices(input: {
  readonly expertFirstName: string | null | undefined;
  readonly candidates: readonly BookableNoticeCandidate[];
  readonly mintId: () => string;
}): BookableNoticePlan {
  const trimmed = input.expertFirstName?.trim() ?? '';
  const expertFirstName = trimmed === '' ? FALLBACK_EXPERT_FIRST_NAME : trimmed;

  const counts = new Map<ExpertBookableOnCasePayload['reason'], number>();
  const payloads = input.candidates.map((candidate) => {
    counts.set(candidate.reason, (counts.get(candidate.reason) ?? 0) + 1);
    return {
      correlationId: input.mintId(),
      engagementId: candidate.engagementId,
      recipientId: candidate.recipientId,
      expertFirstName,
      caseTitle: capCaseTitle(candidate.caseTitle),
      reason: candidate.reason,
    };
  });

  const analytics = [...counts.entries()].map(([reason, case_count]) => ({ reason, case_count }));
  return { payloads, analytics };
}
