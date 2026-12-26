'use client';

import { useCallback, useState } from 'react';
import Link from 'next/link';
import { BaloCard } from '@/components/balo/card/balo-card';
import { Button } from '@/components/ui/button';
import { NOT_CLOSE_TO_ANY, plural, requestsLabel } from '../_lib/starter-copy';
import type { SuggestionDto } from '../_lib/starters-admin-types';
import type { StarterActions } from './starter-actions';

interface SuggestionCardProps {
  suggestion: SuggestionDto;
  canManage: boolean;
  busy: boolean;
  actions: StarterActions;
}

/** One AI-suggested starter: what it fills in, what is behind it, and the staff decisions. */
export function SuggestionCard({
  suggestion,
  canManage,
  busy,
  actions,
}: Readonly<SuggestionCardProps>): React.JSX.Element {
  const { id, label } = suggestion;
  const [open, setOpen] = useState(false);
  const hasRequests = suggestion.requests.length > 0;
  const listId = `suggestion-${id}-requests`;

  const toggle = useCallback((): void => setOpen((value) => !value), []);
  const approve = useCallback((): void => actions.approve(id), [actions, id]);
  const edit = useCallback((): void => actions.openEdit(id), [actions, id]);
  const merge = useCallback((): void => actions.openMerge(id), [actions, id]);
  const hide = useCallback((): void => actions.hide(id), [actions, id]);

  const closest =
    suggestion.closestStarterLabel === null
      ? NOT_CLOSE_TO_ANY
      : `Closest to “${suggestion.closestStarterLabel}”.`;

  return (
    <BaloCard as="article" className="flex flex-col gap-3.5 px-6 py-5">
      <div className="flex flex-col gap-1">
        <h3 className="text-foreground text-base font-semibold">{label}</h3>
        <p className="text-foreground text-sm">Fills the box with: “{suggestion.text}…”</p>
        <p className="text-muted-foreground text-sm">
          {requestsLabel(suggestion.allTime)} from{' '}
          {plural(suggestion.companyCount, 'company', 'companies')}. {closest}
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {canManage && (
          <>
            <Button
              type="button"
              className="h-11"
              disabled={busy}
              aria-label={`Approve ${label}`}
              onClick={approve}
            >
              Approve
            </Button>
            <Button
              type="button"
              variant="outline"
              className="h-11"
              disabled={busy}
              aria-label={`Edit ${label}`}
              onClick={edit}
            >
              Edit
            </Button>
            <Button
              type="button"
              variant="outline"
              className="h-11"
              disabled={busy}
              aria-label={`Merge ${label}`}
              onClick={merge}
            >
              Merge
            </Button>
            <Button
              type="button"
              variant="ghost"
              className="h-11"
              disabled={busy}
              aria-label={`Hide ${label}`}
              onClick={hide}
            >
              Hide
            </Button>
          </>
        )}
        {hasRequests && (
          <Button
            type="button"
            variant="link"
            className="ml-auto h-11"
            aria-expanded={open}
            aria-controls={listId}
            onClick={toggle}
          >
            {open ? 'Close requests' : 'See the requests'}
          </Button>
        )}
      </div>
      {open && hasRequests && (
        <ul id={listId} className="border-border border-t">
          {suggestion.requests.map((request) => (
            <li
              key={request.projectRequestId}
              className="border-border flex flex-wrap justify-between gap-x-4 gap-y-1 border-b py-3 last:border-b-0"
            >
              <Link
                href={`/projects/${request.projectRequestId}`}
                className="text-primary text-sm hover:underline"
              >
                {request.title}
              </Link>
              <span className="text-muted-foreground text-sm">{request.meta}</span>
            </li>
          ))}
        </ul>
      )}
    </BaloCard>
  );
}
