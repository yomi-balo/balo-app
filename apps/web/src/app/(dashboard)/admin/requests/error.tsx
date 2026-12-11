'use client';

import { RequestsError } from './_components/requests-error';

/** BAL-693 — error boundary for the Requests page under `/admin/requests`. */
export default function AdminRequestsError({
  reset,
}: Readonly<{ error: Error & { digest?: string }; reset: () => void }>): React.JSX.Element {
  return <RequestsError title="Requests didn't load" reset={reset} />;
}
