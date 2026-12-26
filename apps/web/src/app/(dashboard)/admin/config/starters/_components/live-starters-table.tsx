'use client';

import { useCallback } from 'react';
import { ChevronDown, ChevronUp } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { LIVE_INTRO, LIVE_TITLE } from '../_lib/starter-copy';
import type { LiveStarterDto } from '../_lib/starters-admin-types';
import type { StarterActions } from './starter-actions';

interface LiveRowProps {
  starter: LiveStarterDto;
  isFirst: boolean;
  isLast: boolean;
  canManage: boolean;
  busy: boolean;
  actions: StarterActions;
}

function LiveRow({
  starter,
  isFirst,
  isLast,
  canManage,
  busy,
  actions,
}: Readonly<LiveRowProps>): React.JSX.Element {
  const { id, label } = starter;
  const up = useCallback((): void => actions.move(id, 'up'), [actions, id]);
  const down = useCallback((): void => actions.move(id, 'down'), [actions, id]);
  const edit = useCallback((): void => actions.openEdit(id), [actions, id]);

  return (
    <tr className="border-border border-t">
      {canManage && (
        <td className="p-2">
          <div className="flex">
            <Button
              type="button"
              variant="ghost"
              className="size-11 p-0"
              aria-label={`Move ${label} up`}
              disabled={busy || isFirst}
              onClick={up}
            >
              <ChevronUp aria-hidden="true" />
            </Button>
            <Button
              type="button"
              variant="ghost"
              className="size-11 p-0"
              aria-label={`Move ${label} down`}
              disabled={busy || isLast}
              onClick={down}
            >
              <ChevronDown aria-hidden="true" />
            </Button>
          </div>
        </td>
      )}
      <th scope="row" className="px-2 py-3 text-left font-normal first:pl-4">
        <div className="text-foreground font-medium">{label}</div>
        <div className="text-muted-foreground">{starter.text}…</div>
      </th>
      <td className="px-2 py-3 text-right font-medium tabular-nums">{starter.last90Days}</td>
      <td className="text-muted-foreground px-2 py-3 text-right tabular-nums">{starter.allTime}</td>
      <td className="py-3 pr-2 pl-6">
        <div>{starter.placement}</div>
        {starter.pinLine !== null && <div className="text-muted-foreground">{starter.pinLine}</div>}
      </td>
      {canManage && (
        <td className="p-2">
          <Button
            type="button"
            variant="link"
            className="h-11"
            aria-label={`Edit ${label}`}
            disabled={busy}
            onClick={edit}
          >
            Edit
          </Button>
        </td>
      )}
    </tr>
  );
}

interface LiveStartersTableProps {
  live: readonly LiveStarterDto[];
  canManage: boolean;
  busy: boolean;
  actions: StarterActions;
}

/** Every live starter in staff order, with its counts and where clients see it. */
export function LiveStartersTable({
  live,
  canManage,
  busy,
  actions,
}: Readonly<LiveStartersTableProps>): React.JSX.Element {
  return (
    <section className="flex flex-col gap-4" aria-labelledby="starters-live">
      <div className="flex flex-col gap-1">
        <h2 id="starters-live" className="text-foreground text-lg font-semibold">
          {LIVE_TITLE}
        </h2>
        <p className="text-muted-foreground text-sm">{LIVE_INTRO}</p>
      </div>
      <div
        role="region"
        aria-label={`${LIVE_TITLE} table`}
        tabIndex={0}
        className="border-border focus-visible:ring-ring overflow-x-auto rounded-2xl border focus-visible:ring-2 focus-visible:outline-none"
      >
        <table className="w-full min-w-[760px] border-collapse text-left text-sm">
          <thead>
            <tr className="text-muted-foreground">
              {canManage && (
                <th scope="col" className="w-[12%] py-3 pl-4 font-medium">
                  Order
                </th>
              )}
              <th scope="col" className="px-2 py-3 font-medium">
                Option
              </th>
              <th scope="col" className="w-[13%] px-2 py-3 text-right font-medium">
                Last 90 days
              </th>
              <th scope="col" className="w-[10%] px-2 py-3 text-right font-medium">
                All time
              </th>
              <th scope="col" className="w-[17%] py-3 pr-2 pl-6 font-medium">
                Clients
              </th>
              {canManage && (
                <th scope="col" className="w-[9%]">
                  <span className="sr-only">Actions</span>
                </th>
              )}
            </tr>
          </thead>
          <tbody>
            {live.map((starter, index) => (
              <LiveRow
                key={starter.id}
                starter={starter}
                isFirst={index === 0}
                isLast={index === live.length - 1}
                canManage={canManage}
                busy={busy}
                actions={actions}
              />
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
