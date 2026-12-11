'use client';

import { useCallback } from 'react';
import { Mail } from 'lucide-react';
import { LocalDate } from '@/components/local-date';
import { Button } from '@/components/ui/button';
import type { PartyInviteView } from '@/lib/team-members/types';
import type { JoinedLine } from './members-format';

interface InviteRowProps {
  party: 'company' | 'agency';
  invite: PartyInviteView;
  line: JoinedLine;
  busy: boolean;
  onResend: (invite: PartyInviteView) => void;
  onCancel: (invite: PartyInviteView) => void;
}

/** One invite still waiting: a dashed mail avatar, the address, who sent it and when, Resend and Cancel invite. */
export function InviteRow({
  party,
  invite,
  line,
  busy,
  onResend,
  onCancel,
}: Readonly<InviteRowProps>): React.JSX.Element {
  const handleResend = useCallback(() => onResend(invite), [onResend, invite]);
  const handleCancel = useCallback(() => onCancel(invite), [onCancel, invite]);

  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2 py-3">
      <span
        aria-hidden="true"
        className="text-muted-foreground border-muted-foreground/55 grid h-9 w-9 flex-none place-items-center rounded-full border-[1.5px] border-dashed"
      >
        <Mail className="h-4 w-4" />
      </span>
      <div className="min-w-0 flex-1 basis-48">
        <div className="text-foreground truncate text-sm font-semibold">{invite.email}</div>
        <div className="text-muted-foreground flex flex-wrap items-center gap-x-2 text-xs">
          <span>
            {line.lead} <LocalDate iso={line.iso} />
          </span>
          <span aria-hidden="true">·</span>
          <span>
            {party === 'agency' ? 'Waiting for them to apply' : 'Waiting for them to join'}
          </span>
        </div>
      </div>
      <div className="flex flex-none items-center gap-1.5">
        <Button
          type="button"
          variant="ghost"
          size="sm"
          disabled={busy}
          onClick={handleResend}
          aria-label={`Resend invite to ${invite.email}`}
          className="min-h-11 sm:min-h-8"
        >
          Resend
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          disabled={busy}
          onClick={handleCancel}
          aria-label={`Cancel invite to ${invite.email}`}
          className="min-h-11 sm:min-h-8"
        >
          Cancel invite
        </Button>
      </div>
    </div>
  );
}
