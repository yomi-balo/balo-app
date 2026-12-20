'use client';

import { useCallback, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Loader2 } from 'lucide-react';
import * as Sentry from '@sentry/nextjs';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { retryTaxLockAction } from '@/app/(dashboard)/projects/[requestId]/_actions/retry-tax-lock';

interface RetryTaxLockButtonProps {
  requestId: string;
}

const UNEXPECTED_ERROR = 'Could not lock the tax. Please try again.';

/**
 * BAL-713 — staff re-run the tax lock once the rule that held it is fixed. A solid primary
 * button; the Server Action gates on the platform capability and re-resolves the tax in one
 * transaction, so this only reports the outcome and refreshes the panel on success.
 */
export function RetryTaxLockButton({
  requestId,
}: Readonly<RetryTaxLockButtonProps>): React.JSX.Element {
  const router = useRouter();
  const [pending, setPending] = useState(false);

  const handleClick = useCallback((): void => {
    setPending(true);
    retryTaxLockAction({ requestId })
      .then((result) => {
        if (result.success) {
          toast.success(result.message);
          router.refresh();
        } else {
          toast.error(result.error);
        }
      })
      .catch((error: unknown) => {
        Sentry.captureException(error);
        toast.error(UNEXPECTED_ERROR);
      })
      .finally(() => setPending(false));
  }, [requestId, router]);

  return (
    <Button type="button" size="sm" onClick={handleClick} disabled={pending} className="gap-1.5">
      {pending && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />}
      Try again
    </Button>
  );
}
