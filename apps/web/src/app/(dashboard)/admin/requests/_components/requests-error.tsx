'use client';

import { AlertCircle } from 'lucide-react';
import { Button } from '@/components/ui/button';

interface RequestsErrorProps {
  title: string;
  reset: () => void;
}

/**
 * BAL-693 — the recoverable error state shared by the `/admin/requests` segments' `error.tsx`
 * files. Same shape as `admin/error.tsx`. It never renders the error or its digest, and says
 * plainly that nothing was saved: both pages only read until the brief is submitted.
 */
export function RequestsError({ title, reset }: Readonly<RequestsErrorProps>): React.JSX.Element {
  return (
    <div className="flex flex-col items-center justify-center py-16 text-center">
      <div className="bg-destructive/10 mb-4 rounded-xl p-4">
        <AlertCircle className="text-destructive h-8 w-8" aria-hidden="true" />
      </div>
      <h3 className="text-foreground text-lg font-semibold">{title}</h3>
      <p className="text-muted-foreground mt-1 max-w-sm text-sm">
        Nothing was saved. Try again in a moment.
      </p>
      <Button onClick={reset} variant="outline" className="mt-4">
        Try again
      </Button>
    </div>
  );
}
