/** Why a match run failed in a way no retry can fix. */
export type RequestStarterMatchFailureReason = 'model_unavailable' | 'truncated';

/**
 * A classified, terminal failure. The job layer re-throws it as BullMQ's `UnrecoverableError`.
 * `cause` is logged by class name only, never persisted.
 */
export class RequestStarterMatchError extends Error {
  constructor(
    readonly reason: RequestStarterMatchFailureReason,
    message: string,
    readonly cause?: unknown
  ) {
    super(message);
    this.name = 'RequestStarterMatchError';
  }
}

/**
 * A starter was written after the job read its candidates, so the model's answer was formed
 * without it. RETRYABLE: the next attempt re-reads the candidates, which is what stops two
 * similar requests together from each proposing the same new starter.
 */
export class StaleStarterCandidatesError extends Error {
  constructor(projectRequestId: string) {
    super(`Starter candidates changed while matching request ${projectRequestId}`);
    this.name = 'StaleStarterCandidatesError';
  }
}

/**
 * The model's answer failed the interpreter (an unknown ref, an unusable label). RETRYABLE: the
 * model is stochastic, so a second attempt can have a go. The message never carries the output.
 */
export class InvalidStarterMatchOutputError extends Error {
  constructor(projectRequestId: string) {
    super(`Model output for request ${projectRequestId} was not a usable starter match`);
    this.name = 'InvalidStarterMatchOutputError';
  }
}
