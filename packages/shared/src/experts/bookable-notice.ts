import { capCaseTitle } from '../engagements/case-title';

/** Why the client is waiting: they rang and nobody answered, or their first message opened the case. */
export type BookableNoticeReason = 'missed_call' | 'opened_by_message';

/**
 * Structurally identical to `ExpertBookableOnCasePayload` in `../notifications`, restated here
 * because this subpath must not reach a notification module.
 */
export interface BookableNoticePayload {
  correlationId: string;
  engagementId: string;
  recipientId: string;
  expertFirstName: string;
  caseTitle: string;
  reason: BookableNoticeReason;
}

/** A case whose client is waiting on an expert who just became bookable. */
export interface BookableNoticeCandidate {
  readonly engagementId: string;
  readonly recipientId: string;
  readonly caseTitle: string;
  readonly reason: BookableNoticeReason;
}

export interface BookableNoticeAnalytics {
  readonly reason: BookableNoticeReason;
  readonly case_count: number;
}

export interface BookableNoticePlan {
  readonly payloads: BookableNoticePayload[];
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

  const counts = new Map<BookableNoticeReason, number>();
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
