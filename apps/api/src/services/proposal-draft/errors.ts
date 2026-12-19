import type { ProposalDraftFailureReason } from '@balo/shared/project-requests';
import type { AiInjectionAnalytics } from '@balo/analytics/events';

/**
 * A classified, terminal failure — carries the closed `ProposalDraftFailureReason` literal the
 * worker persists via `markFailed`. `cause` (when present) is logged, never persisted.
 */
export class ProposalDraftGenerationError extends Error {
  constructor(
    readonly reason: ProposalDraftFailureReason,
    message: string,
    readonly cause?: unknown,
    /** What the injection scan found, when this failure came from it; the job layer reports it. */
    readonly injection?: AiInjectionAnalytics
  ) {
    super(message);
    this.name = 'ProposalDraftGenerationError';
  }
}
