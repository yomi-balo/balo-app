'use client';

import { History } from 'lucide-react';
import { SectionCard, SectionEmpty, SectionError } from '@/components/balo/section/section-states';
import type { ConfigChangeDto } from '../_lib/tax-config-types';
import { formatChangeDate } from '../_lib/tax-config-view';

interface RecentChangesSectionProps {
  /** `null` means the read failed; the card shows its error state instead. */
  changes: readonly ConfigChangeDto[] | null;
  onRetry: () => void;
}

/** Every change to this page, with who made it, when, and why. */
export function RecentChangesSection({
  changes,
  onRetry,
}: Readonly<RecentChangesSectionProps>): React.JSX.Element {
  let body: React.ReactNode;
  if (changes === null) {
    body = <SectionError label="recent changes" onRetry={onRetry} />;
  } else if (changes.length === 0) {
    body = (
      <SectionEmpty
        icon={History}
        title="Your changes will show up here"
        body="Changes made on this page appear here, with who made them and why."
      />
    );
  } else {
    body = (
      <ul className="flex flex-col gap-3">
        {changes.map((change) => (
          <li key={change.id} className="flex items-start gap-2.5">
            <History
              className="text-muted-foreground mt-0.5 size-3.5 flex-none"
              aria-hidden="true"
            />
            <div className="min-w-0">
              <p className="text-foreground text-[13px] font-semibold">{change.what}</p>
              <p className="text-muted-foreground text-xs [overflow-wrap:anywhere]">
                {`${change.who} · ${formatChangeDate(change.whenIso)}`}
                {change.reason !== null && ` · "${change.reason}"`}
              </p>
            </div>
          </li>
        ))}
      </ul>
    );
  }

  return (
    <SectionCard
      title="Recent changes"
      description="Every change to this page, with who made it and why."
    >
      {body}
    </SectionCard>
  );
}
