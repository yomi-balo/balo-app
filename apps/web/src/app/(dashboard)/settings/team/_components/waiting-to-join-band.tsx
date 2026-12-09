'use client';

import { InfoNote } from '@/components/balo/section/section-states';
import type { TeamMembersDto } from '@/lib/team-members/types';
import { RequestRow } from './request-row';
import type { JoinRequestQueue } from './use-join-request-queue';

type JoinMode = NonNullable<TeamMembersDto['joinMode']>;

const MODE_LABEL: Record<Exclude<JoinMode, 'request'>, string> = {
  auto: 'Automatic',
  off: 'Off',
};

interface WaitingToJoinBandProps {
  mode: JoinMode;
  queue: JoinRequestQueue;
}

/**
 * The "Waiting to join" band at the top of the Members card (BAL-347 queue, folded in by
 * BAL-684). Renders nothing when no one is waiting — the card's header pill and this band
 * disappear together. When the join mode is not "request", an InfoNote ties any still-waiting
 * requests to the mode so the admin knows they need a decision.
 */
export function WaitingToJoinBand({
  mode,
  queue,
}: Readonly<WaitingToJoinBandProps>): React.JSX.Element | null {
  const { visible, errorIds, busyIds, onApprove, onDecline } = queue;
  if (visible.length === 0) return null;

  return (
    <div className="border-primary/15 bg-primary/5 mb-2 rounded-2xl border px-3.5 pt-3 pb-1">
      <p className="text-primary text-[12.5px] font-semibold">Waiting to join</p>
      {mode !== 'request' && (
        <div className="mt-2.5">
          <InfoNote>
            Join mode is set to <strong>{MODE_LABEL[mode]}</strong>, so new requests won&apos;t
            arrive. The requests still waiting here need a decision.
          </InfoNote>
        </div>
      )}
      <ul>
        {visible.map((request, index) => (
          <li key={request.id} className={index === 0 ? undefined : 'border-primary/15 border-t'}>
            <RequestRow
              request={request}
              hasError={errorIds.has(request.id)}
              disabled={busyIds.has(request.id)}
              onApprove={onApprove}
              onDecline={onDecline}
            />
          </li>
        ))}
      </ul>
    </div>
  );
}
