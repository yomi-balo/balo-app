'use client';

import { useCallback, useEffect, useRef, useState, useTransition } from 'react';
import { AlertCircle, Check, Loader2, Search, UserPlus } from 'lucide-react';
import { toast } from 'sonner';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { track, PROJECT_EVENTS } from '@/lib/analytics';
import {
  searchExpertsForInviteAction,
  type ExpertInviteOption,
} from '@/app/(dashboard)/projects/[requestId]/_actions/search-experts-for-invite';
import { inviteExpertsAction } from '@/app/(dashboard)/projects/[requestId]/_actions/invite-experts';

interface ExpertInviteDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  requestId: string;
  /** expert_profiles.ids already on this request — shown disabled / pre-filtered. */
  alreadyInvitedIds: readonly string[];
  /**
   * BAL-720 — `propose` when nobody at the client company has joined: each expert picked is asked
   * for a proposal straight away. Defaults to the ordinary invite.
   */
  mode?: 'invite' | 'propose';
}

type LoadState =
  | { kind: 'idle' }
  | { kind: 'loading' }
  | { kind: 'error' }
  | { kind: 'loaded'; experts: ExpertInviteOption[] };

function deriveInitials(name: string): string {
  return (
    name
      .split(' ')
      .filter(Boolean)
      .slice(0, 2)
      .map((p) => p[0]?.toUpperCase() ?? '')
      .join('') || '?'
  );
}

/** The copy that differs between the ordinary invite and the invite-to-propose dialog. */
const MODE_COPY = {
  invite: {
    title: 'Invite experts',
    description: 'Search and select the specialists you want to invite to this request.',
    confirmIdle: 'Invite experts',
    confirmFor: (count: number): string => `Invite ${count} expert${count === 1 ? '' : 's'}`,
    success: (count: number): string =>
      count === 1 ? '1 expert invited.' : `${count} experts invited.`,
  },
  propose: {
    title: 'Invite to send a proposal',
    description:
      "Each expert you pick is asked for a proposal straight away and gets one email. Invite one expert unless there's a reason to ask more.",
    confirmIdle: 'Invite to send a proposal',
    confirmFor: (count: number): string =>
      `Invite ${count} expert${count === 1 ? '' : 's'} to send a proposal`,
    success: (count: number, expertName?: string): string => {
      if (count !== 1) return `${count} experts asked for a proposal.`;
      return expertName ? `${expertName} asked for a proposal.` : '1 expert asked for a proposal.';
    },
  },
} as const;

/** Confirm-button label for the current pending/selection state (no nested ternary). */
function inviteButtonLabel(mode: 'invite' | 'propose', isInviting: boolean, count: number): string {
  if (isInviting) return 'Inviting…';
  if (count === 0) return MODE_COPY[mode].confirmIdle;
  return MODE_COPY[mode].confirmFor(count);
}

/**
 * Admin expert picker — searches experts via `searchExpertsForInviteAction`,
 * multi-selects, and persists via `inviteExpertsAction`. All four async states:
 * loading (spinner), empty ("No experts match"), error (retry), results
 * (selectable rows). Already-invited experts and experts who paused new work render disabled. Fires
 * `PROJECT_EXPERT_INVITED` per invite + `PROJECT_REQUEST_STATUS_TRANSITIONED` when
 * the request advanced.
 */
export function ExpertInviteDialog({
  open,
  onOpenChange,
  requestId,
  alreadyInvitedIds,
  mode = 'invite',
}: Readonly<ExpertInviteDialogProps>): React.JSX.Element {
  const [query, setQuery] = useState('');
  const [loadState, setLoadState] = useState<LoadState>({ kind: 'idle' });
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [isInviting, startInviting] = useTransition();
  const alreadyInvited = new Set(alreadyInvitedIds);

  // Fire-and-forget search: returns void (not a promise) so call sites need no
  // `void` operator and trip no floating-promise lint. Rejections fall through to
  // the error state alongside an unsuccessful result.
  const runSearch = useCallback((q: string): void => {
    setLoadState({ kind: 'loading' });
    searchExpertsForInviteAction({ q: q.trim() || undefined })
      .then((result) => {
        setLoadState(
          result.success ? { kind: 'loaded', experts: result.experts } : { kind: 'error' }
        );
      })
      .catch(() => {
        setLoadState({ kind: 'error' });
      });
  }, []);

  // Load on open; reset on close.
  useEffect(() => {
    if (open) {
      setSelected(new Set());
      setQuery('');
      runSearch('');
    }
  }, [open, runSearch]);

  // Debounced re-search as the query changes (only while open).
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    if (!open) return;
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => {
      runSearch(query);
    }, 300);
    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
    };
  }, [query, open, runSearch]);

  const toggle = useCallback((id: string): void => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  }, []);

  const handleInvite = useCallback((): void => {
    const expertProfileIds = Array.from(selected);
    if (expertProfileIds.length === 0) return;

    startInviting(async () => {
      const result = await inviteExpertsAction({ requestId, expertProfileIds });
      if (!result.success) {
        toast.error(result.error);
        return;
      }

      if (result.invitedCount === 0) {
        toast.info('Those experts were already invited.');
        onOpenChange(false);
        return;
      }

      for (const invitee of result.invited) {
        track(PROJECT_EVENTS.PROJECT_EXPERT_INVITED, {
          request_id: requestId,
          relationship_id: invitee.relationshipId,
          expert_id: invitee.expertProfileId,
          actor: 'admin',
        });
      }

      if (result.transitioned && result.from) {
        track(PROJECT_EVENTS.PROJECT_REQUEST_STATUS_TRANSITIONED, {
          request_id: requestId,
          from: result.from,
          to: result.to ?? 'experts_invited',
          actor: 'admin',
          ...(result.firstAdminActionMs === undefined
            ? {}
            : { time_to_first_admin_action_ms: result.firstAdminActionMs }),
        });
      }

      const invitedName =
        result.invitedCount === 1 && loadState.kind === 'loaded'
          ? loadState.experts.find((e) => e.id === result.invited[0]?.expertProfileId)?.name
          : undefined;
      // The server decides the path at call time; the dialog's `mode` is only the page-load guess.
      const servedMode = result.mode === 'invite_to_propose' ? 'propose' : 'invite';
      toast.success(MODE_COPY[servedMode].success(result.invitedCount, invitedName));
      onOpenChange(false);
    });
  }, [selected, requestId, onOpenChange, loadState]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{MODE_COPY[mode].title}</DialogTitle>
          <DialogDescription>{MODE_COPY[mode].description}</DialogDescription>
        </DialogHeader>

        {/* Search input */}
        <div className="relative">
          <Search
            className="text-muted-foreground pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2"
            aria-hidden="true"
          />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search experts by name or expertise"
            aria-label="Search experts"
            className="border-input bg-background focus-visible:ring-ring h-10 w-full rounded-lg border pr-3 pl-9 text-sm focus-visible:ring-2 focus-visible:outline-none"
          />
        </div>

        {/* BAL-431 / ADR-1048 §1 — "the invite flow tells clients so in one line": a newly
            invited expert inherits every prior share-to-all file the moment their track
            exists (the dynamic `all_live_tracks` audience is evaluated at READ time). */}
        <p className="text-muted-foreground text-xs">
          Experts you invite now will also see the files you&apos;ve already shared with everyone
          invited.
        </p>

        {/* Results region — all four async states */}
        <div className="max-h-72 min-h-40 overflow-y-auto" aria-busy={loadState.kind === 'loading'}>
          {loadState.kind === 'loading' && (
            <div className="text-muted-foreground flex h-40 flex-col items-center justify-center gap-2 text-sm">
              <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" />
              <span>Loading experts…</span>
            </div>
          )}

          {loadState.kind === 'error' && (
            <div className="flex h-40 flex-col items-center justify-center gap-3 text-center">
              <AlertCircle className="text-destructive h-5 w-5" aria-hidden="true" />
              <p className="text-muted-foreground text-sm">Couldn&apos;t load experts.</p>
              <Button variant="outline" size="sm" onClick={() => runSearch(query)}>
                Try again
              </Button>
            </div>
          )}

          {loadState.kind === 'loaded' && loadState.experts.length === 0 && (
            <div className="text-muted-foreground flex h-40 flex-col items-center justify-center gap-1 text-center text-sm">
              <p className="text-foreground font-medium">No experts match</p>
              <p>Try a different search.</p>
            </div>
          )}

          {loadState.kind === 'loaded' && loadState.experts.length > 0 && (
            <ul className="flex flex-col gap-1.5 py-1">
              {loadState.experts.map((expert) => {
                const isInvited = alreadyInvited.has(expert.id);
                const isPaused = !expert.availableForWork;
                const isLocked = isInvited || isPaused;
                const isSelected = selected.has(expert.id);
                return (
                  <li key={expert.id}>
                    <button
                      type="button"
                      disabled={isLocked}
                      aria-pressed={isSelected}
                      onClick={() => toggle(expert.id)}
                      className={cn(
                        'flex w-full items-center gap-3 rounded-xl border px-3 py-2.5 text-left transition-colors',
                        isLocked && 'cursor-not-allowed opacity-60',
                        !isLocked && isSelected && 'border-primary bg-primary/5',
                        !isLocked && !isSelected && 'border-border hover:bg-muted/50'
                      )}
                    >
                      <span className="bg-muted text-muted-foreground flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-[11px] font-semibold">
                        {deriveInitials(expert.name)}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="text-foreground block truncate text-sm font-medium">
                          {expert.name}
                        </span>
                        {expert.headline && (
                          <span className="text-muted-foreground block truncate text-xs">
                            {expert.headline}
                          </span>
                        )}
                      </span>
                      {isLocked ? (
                        <span className="text-muted-foreground shrink-0 text-xs font-medium">
                          {isInvited ? 'Already invited' : 'Not taking on new work'}
                        </span>
                      ) : (
                        <span
                          className={cn(
                            'flex h-5 w-5 shrink-0 items-center justify-center rounded-md border',
                            isSelected
                              ? 'border-primary bg-primary text-primary-foreground'
                              : 'border-border'
                          )}
                          aria-hidden="true"
                        >
                          {isSelected && <Check className="h-3.5 w-3.5" />}
                        </span>
                      )}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={isInviting}>
            Cancel
          </Button>
          <Button onClick={handleInvite} disabled={isInviting || selected.size === 0}>
            <UserPlus className="h-4 w-4" aria-hidden="true" />
            {inviteButtonLabel(mode, isInviting, selected.size)}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
