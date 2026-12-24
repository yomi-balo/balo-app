'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import * as Sentry from '@sentry/nextjs';
import { toast } from 'sonner';
import { ChevronLeft, Lock, Sparkles } from 'lucide-react';
import { InfoNote, SectionCard, SectionError } from '@/components/balo/section/section-states';
import { Button } from '@/components/ui/button';
import { createRequestStarterAction } from '../_actions/create-request-starter';
import { mergeRequestStarterAction } from '../_actions/merge-request-starter';
import { moveRequestStarterAction } from '../_actions/move-request-starter';
import { setRequestStarterStatusAction } from '../_actions/set-request-starter-status';
import { updateRequestStarterAction } from '../_actions/update-request-starter';
import { PAGE_INTRO, PAGE_TITLE, READ_ONLY_NOTE } from '../_lib/starter-copy';
import type { StarterActionResult, StartersAdminView } from '../_lib/starters-admin-types';
import { AwayStartersSection } from './away-starters-section';
import { LiveStartersTable } from './live-starters-table';
import { MergeStarterDialog, type MergeSource } from './merge-starter-dialog';
import { ShowingNowSection } from './showing-now-section';
import type { StarterActions } from './starter-actions';
import { StarterDialog, type EditTarget, type StarterFormValues } from './starter-dialog';
import { SuggestionsSection } from './suggestions-section';

const UNEXPECTED_ERROR = 'Something went wrong. Check the list before trying again.';

type DialogState =
  | { kind: 'edit'; target: EditTarget }
  | { kind: 'merge'; source: MergeSource }
  | null;

interface UndoStep {
  starterId: string;
  action: 'restore' | 'hide';
}

type Perform = (
  run: () => Promise<StarterActionResult>,
  undo?: UndoStep
) => Promise<StarterActionResult>;

/** Ends a promise chain nobody awaits: `perform` never rejects, but a bug must still be seen. */
function fire(promise: Promise<unknown> | undefined): void {
  promise?.catch((error: unknown) => Sentry.captureException(error));
}

interface StartersWorkspaceProps {
  /** `null` means the read failed; the page shows an error card instead of the sections. */
  view: StartersAdminView | null;
  canManage: boolean;
  /** The Sydney day, computed on the server so there is no client clock mismatch. */
  todayInPinZone: string;
}

/**
 * The staff Starter suggestions body. Every write is one of five Server Actions; this component
 * owns the open dialog, the busy flag, and a Sonner toast per mutation. Hiding a starter and
 * merging one toast an Undo that restores it; approving toasts an Undo that hides it again.
 */
export function StartersWorkspace({
  view,
  canManage,
  todayInPinZone,
}: Readonly<StartersWorkspaceProps>): React.JSX.Element {
  const router = useRouter();
  const [dialog, setDialog] = useState<DialogState>(null);
  const [busy, setBusy] = useState(false);
  const performRef = useRef<Perform | null>(null);

  const perform = useCallback<Perform>(
    async (run, undoStep) => {
      setBusy(true);
      try {
        const result = await run();
        if (!result.success) {
          if (result.code !== 'label_taken') toast.error(result.error);
          return result;
        }
        const undo =
          undoStep === undefined
            ? undefined
            : {
                action: {
                  label: 'Undo',
                  onClick: () =>
                    fire(performRef.current?.(() => setRequestStarterStatusAction(undoStep))),
                },
              };
        toast.success(result.message, undo);
        setDialog(null);
        return result;
      } catch (error) {
        Sentry.captureException(error);
        toast.error(UNEXPECTED_ERROR);
        return { success: false, error: UNEXPECTED_ERROR };
      } finally {
        setBusy(false);
        // A write may have committed before a throw, so always show what is actually saved.
        router.refresh();
      }
    },
    [router]
  );

  useEffect(() => {
    performRef.current = perform;
  }, [perform]);

  const runStatus = useCallback(
    (id: string, action: 'approve' | 'hide' | 'restore', undoStep?: UndoStep): void =>
      fire(perform(() => setRequestStarterStatusAction({ starterId: id, action }), undoStep)),
    [perform]
  );

  const actions = useMemo<StarterActions>(
    () => ({
      approve: (id) => runStatus(id, 'approve', { starterId: id, action: 'hide' }),
      hide: (id) => runStatus(id, 'hide', { starterId: id, action: 'restore' }),
      restore: (id) => runStatus(id, 'restore'),
      move: (id, direction) =>
        fire(perform(() => moveRequestStarterAction({ starterId: id, direction }))),
      openEdit: (id) => {
        const suggestion = view?.suggestions.find((row) => row.id === id);
        const live = view?.live.find((row) => row.id === id);
        if (suggestion !== undefined) {
          setDialog({ kind: 'edit', target: { kind: 'suggested', starter: suggestion } });
        } else if (live !== undefined) {
          setDialog({ kind: 'edit', target: { kind: 'live', starter: live } });
        }
      },
      openMerge: (id) => {
        const row =
          view?.suggestions.find((candidate) => candidate.id === id) ??
          view?.live.find((candidate) => candidate.id === id);
        if (row === undefined) return;
        setDialog({
          kind: 'merge',
          source: {
            id,
            label: row.label,
            allTime: row.allTime,
            closestStarterId: row.closestStarterId,
          },
        });
      },
    }),
    [perform, runStatus, view]
  );

  const openAdd = useCallback((): void => setDialog({ kind: 'edit', target: { kind: 'new' } }), []);
  const closeDialog = useCallback((): void => setDialog(null), []);
  const retry = useCallback((): void => router.refresh(), [router]);

  const save = useCallback(
    (values: StarterFormValues): Promise<StarterActionResult> => {
      const target = dialog?.kind === 'edit' ? dialog.target : null;
      if (target === null) {
        return Promise.resolve({ success: false, error: UNEXPECTED_ERROR });
      }
      if (target.kind === 'new') return perform(() => createRequestStarterAction(values));
      const approving = target.kind === 'suggested';
      return perform(
        () =>
          updateRequestStarterAction({
            starterId: target.starter.id,
            ...values,
            approve: approving,
          }),
        approving ? { starterId: target.starter.id, action: 'hide' } : undefined
      );
    },
    [dialog, perform]
  );

  const mergeFrom = useCallback(
    (sourceId: string, targetId: string): void =>
      fire(
        perform(() => mergeRequestStarterAction({ starterId: sourceId, targetId }), {
          starterId: sourceId,
          action: 'restore',
        })
      ),
    [perform]
  );
  const mergeFromDialog = useCallback(
    (targetId: string): void => {
      if (dialog?.kind === 'merge') mergeFrom(dialog.source.id, targetId);
    },
    [dialog, mergeFrom]
  );
  const mergeFromEdit = useCallback((id: string): void => actions.openMerge(id), [actions]);
  const hideFromEdit = useCallback((id: string): void => actions.hide(id), [actions]);

  return (
    <div className="mx-auto flex max-w-[1088px] flex-col gap-12">
      <div className="flex flex-col gap-4">
        <Link
          href="/admin/catalogue"
          className="text-muted-foreground hover:text-foreground focus-visible:ring-ring -ml-1 inline-flex min-h-[44px] w-fit items-center gap-1 rounded-lg text-sm transition-colors focus-visible:ring-2 focus-visible:outline-none"
        >
          <ChevronLeft className="size-4" aria-hidden="true" />
          Back to catalogue
        </Link>
        <header className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex max-w-[620px] items-start gap-3.5">
            <span
              aria-hidden="true"
              className="bg-primary/10 text-primary flex size-11 flex-none items-center justify-center rounded-xl"
            >
              <Sparkles className="size-5" />
            </span>
            <div className="min-w-0">
              <h1 className="text-foreground text-2xl font-semibold tracking-tight">
                {PAGE_TITLE}
              </h1>
              <p className="text-muted-foreground mt-1 text-sm">{PAGE_INTRO}</p>
            </div>
          </div>
          {canManage && view !== null && (
            <Button type="button" className="h-11" disabled={busy} onClick={openAdd}>
              Add option
            </Button>
          )}
        </header>
        {!canManage && <InfoNote icon={Lock}>{READ_ONLY_NOTE}</InfoNote>}
      </div>

      {view === null ? (
        <SectionCard title="Starter suggestions">
          <SectionError label="the starter suggestions" onRetry={retry} />
        </SectionCard>
      ) : (
        <>
          <ShowingNowSection shown={view.shownNow} />
          <SuggestionsSection
            suggestions={view.suggestions}
            canManage={canManage}
            busy={busy}
            actions={actions}
          />
          <LiveStartersTable live={view.live} canManage={canManage} busy={busy} actions={actions} />
          <AwayStartersSection
            away={view.away}
            canManage={canManage}
            busy={busy}
            actions={actions}
          />
          {canManage && dialog?.kind === 'edit' && (
            <StarterDialog
              key={dialog.target.kind === 'new' ? 'new' : dialog.target.starter.id}
              target={dialog.target}
              liveRows={view.live}
              today={todayInPinZone}
              busy={busy}
              onSave={save}
              onMerge={mergeFromEdit}
              onHide={hideFromEdit}
              onClose={closeDialog}
            />
          )}
          {canManage && dialog?.kind === 'merge' && (
            <MergeStarterDialog
              key={dialog.source.id}
              source={dialog.source}
              targets={view.mergeTargets}
              busy={busy}
              onMerge={mergeFromDialog}
              onClose={closeDialog}
            />
          )}
        </>
      )}
    </div>
  );
}
