/**
 * What an R2 failure may put in a log line: the error name (for an AWS SDK error this is the S3
 * error code, e.g. `NoSuchKey`, `AccessDenied`) and the HTTP status. Never `error.message`: an S3
 * message is vendor text that can echo the object key back, and a project-document key must
 * never reach the logs (BAL-254 plan §12.10).
 */
export function describeR2ErrorForLog(error: unknown): {
  errorName: string;
  httpStatus: number | null;
} {
  if (typeof error !== 'object' || error === null) {
    return { errorName: 'unknown', httpStatus: null };
  }
  const candidate = error as { name?: unknown; $metadata?: { httpStatusCode?: unknown } };
  const status = candidate.$metadata?.httpStatusCode;
  return {
    errorName: typeof candidate.name === 'string' ? candidate.name : 'unknown',
    httpStatus: typeof status === 'number' ? status : null,
  };
}

/** True when an AWS/R2 error signals the object is simply absent: `NoSuchKey`, `NotFound` or 404. */
export function isR2NotFoundError(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) {
    return false;
  }
  const candidate = error as { name?: unknown; $metadata?: { httpStatusCode?: unknown } };
  if (candidate.name === 'NoSuchKey' || candidate.name === 'NotFound') {
    return true;
  }
  return candidate.$metadata?.httpStatusCode === 404;
}
