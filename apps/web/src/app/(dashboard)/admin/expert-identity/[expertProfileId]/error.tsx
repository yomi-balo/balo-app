'use client';

import Link from 'next/link';
import { AlertCircle } from 'lucide-react';
import { Button } from '@/components/ui/button';

/** Recoverable error boundary for the staff expert-identity page: a retry and a way back to Lookup; it makes no claim about what changed. */
export default function AdminExpertIdentityError({
  reset,
}: Readonly<{ error: Error & { digest?: string }; reset: () => void }>): React.JSX.Element {
  return (
    <div className="flex flex-col items-center justify-center py-16 text-center">
      <div className="bg-destructive/10 mb-4 rounded-xl p-4">
        <AlertCircle className="text-destructive h-8 w-8" aria-hidden="true" />
      </div>
      <h3 className="text-foreground text-lg font-semibold">This profile didn&apos;t load</h3>
      <p className="text-muted-foreground mt-1 max-w-sm text-sm">
        Something went wrong loading this page. Check where the profile stands before trying again.
      </p>
      <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
        <Button onClick={reset} variant="outline">
          Try again
        </Button>
        <Button asChild variant="ghost">
          <Link href="/admin/lookup">Back to Lookup</Link>
        </Button>
      </div>
    </div>
  );
}
