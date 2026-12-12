import { Info } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { HELP_SUPPORT_EMAIL } from '@/lib/help/support';

interface RetiredLoginNoticeProps {
  onCreateAccount: () => void;
}

/**
 * Shown on the sign-in page when an agency departure retired the login. It is a notice, not an
 * error: the person did nothing wrong, and it names no agency because the page only has an
 * error code to go on.
 */
export function RetiredLoginNotice({
  onCreateAccount,
}: Readonly<RetiredLoginNoticeProps>): React.JSX.Element {
  return (
    <div
      role="status"
      className="border-border bg-muted/70 flex items-start gap-2.5 rounded-xl border p-3.5 text-sm leading-relaxed"
    >
      <Info className="text-primary mt-1 size-4 shrink-0" aria-hidden="true" />
      <div>
        <p className="text-foreground font-semibold">That login has stopped working</p>
        <p className="text-muted-foreground mt-1">
          It was on an agency&rsquo;s email, and you are no longer on that agency&rsquo;s team on
          Balo.
        </p>
        <p className="text-muted-foreground mt-2">
          To keep using Balo, create an account with a personal email. If you consulted on Balo,
          your approval, expertise and ratings are still yours: ask Balo support to move them
          across.
        </p>
        <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={onCreateAccount}
            className="min-h-11 sm:min-h-8"
          >
            Create an account
          </Button>
          <a
            href={`mailto:${HELP_SUPPORT_EMAIL}`}
            className="text-primary focus-visible:ring-ring inline-flex min-h-11 items-center rounded-sm text-[13px] font-medium underline-offset-4 hover:underline focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:outline-none sm:min-h-8"
          >
            Contact Balo support
          </a>
        </div>
      </div>
    </div>
  );
}
