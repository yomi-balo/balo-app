import { UserRound } from 'lucide-react';

interface RaiseForBannerProps {
  companyName: string;
  contactName: string;
}

/**
 * BAL-693 — the staff raise mode's one visible difference from the client panel: a banner at the
 * top of every step but `done` saying whose request this is. Info tone, from the design's
 * "Raising this for {company} · {contact}".
 */
export function RaiseForBanner({
  companyName,
  contactName,
}: Readonly<RaiseForBannerProps>): React.JSX.Element {
  return (
    <div
      role="status"
      className="border-info/30 bg-info/10 text-foreground flex items-center gap-2 border-b px-5 py-2.5 text-sm"
    >
      <UserRound className="text-info size-4 shrink-0" aria-hidden="true" />
      <p>
        Raising this for <span className="font-medium">{companyName}</span>
        <span aria-hidden="true"> · </span>
        <span className="sr-only">, contact </span>
        {contactName}
      </p>
    </div>
  );
}
