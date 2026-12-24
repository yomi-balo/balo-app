'use client';

import { useCallback } from 'react';
import { Button } from '@/components/ui/button';
import { AWAY_INTRO, AWAY_TITLE, requestsLabel } from '../_lib/starter-copy';
import type { AwayStarterDto } from '../_lib/starters-admin-types';
import type { StarterActions } from './starter-actions';

interface AwayRowProps {
  starter: AwayStarterDto;
  canManage: boolean;
  busy: boolean;
  actions: StarterActions;
}

function AwayRow({ starter, canManage, busy, actions }: Readonly<AwayRowProps>): React.JSX.Element {
  const { id, label, mergedIntoLabel } = starter;
  const restore = useCallback((): void => actions.restore(id), [actions, id]);
  const isMerged = mergedIntoLabel !== null;
  const summary = isMerged
    ? `Merged into “${mergedIntoLabel}”, ${requestsLabel(starter.allTime)} counted there`
    : `Hidden, ${requestsLabel(starter.allTime)}`;

  return (
    <li className="border-border flex min-h-[60px] items-center justify-between gap-4 border-b py-2">
      <div>
        <div className="text-foreground text-sm font-medium">{label}</div>
        <div className="text-muted-foreground text-sm">{summary}</div>
      </div>
      {canManage && (
        <Button
          type="button"
          variant="link"
          className="h-11"
          disabled={busy}
          aria-label={`${isMerged ? 'Undo merge of' : 'Restore'} ${label}`}
          onClick={restore}
        >
          {isMerged ? 'Undo merge' : 'Restore'}
        </Button>
      )}
    </li>
  );
}

interface AwayStartersSectionProps {
  away: readonly AwayStarterDto[];
  canManage: boolean;
  busy: boolean;
  actions: StarterActions;
}

/**
 * Hidden and merged options. Hidden entirely when empty: it is retrospective, and there is
 * nothing staff could act on.
 */
export function AwayStartersSection({
  away,
  canManage,
  busy,
  actions,
}: Readonly<AwayStartersSectionProps>): React.JSX.Element | null {
  if (away.length === 0) return null;
  return (
    <section className="flex flex-col gap-2" aria-labelledby="starters-away">
      <h2 id="starters-away" className="text-foreground text-lg font-semibold">
        {AWAY_TITLE}
      </h2>
      <p className="text-muted-foreground text-sm">{AWAY_INTRO}</p>
      <ul>
        {away.map((starter) => (
          <AwayRow
            key={starter.id}
            starter={starter}
            canManage={canManage}
            busy={busy}
            actions={actions}
          />
        ))}
      </ul>
    </section>
  );
}
