'use client';

import { RequestsError } from '../_components/requests-error';

/** BAL-693 — error boundary for the client setup page under `/admin/requests/new`. */
export default function AdminNewRequestError({
  reset,
}: Readonly<{ error: Error & { digest?: string }; reset: () => void }>): React.JSX.Element {
  return <RequestsError title="The setup form didn't load" reset={reset} />;
}
