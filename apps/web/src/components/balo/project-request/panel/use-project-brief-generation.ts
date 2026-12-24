'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import * as Sentry from '@sentry/nextjs';
import {
  startProjectBriefParseAction,
  type StartProjectBriefParseResult,
} from '@/lib/project-request/actions/start-project-brief-parse';
import { startCaseBriefParseAction } from '@/app/(dashboard)/cases/[engagementId]/_actions/start-case-brief-parse';
import {
  getProjectBriefParseAction,
  type ProjectBriefDraftPatch,
  type ProjectBriefParsePollResult,
} from '@/lib/project-request/actions/get-project-brief-parse';
import type {
  ProjectBriefFailureReason,
  ProjectBriefFollowUp,
} from '@balo/shared/project-requests';
import type { ProjectDocumentRef } from '@/lib/project-request/actions/schemas';

/**
 * BAL-589 — the two things this hook can poll a generation FOR. The requester arm drafts from the
 * client's typed text, their documents or both; `followUp` is set on the draft that answers a
 * follow-up question. The case arm is the "Convert to project" case-history path
 * (`useCaseBriefFlow`). Both start actions resolve to the SAME {@link StartProjectBriefParseResult}
 * shape, so everything past `start()` — the polling, the terminal phases, the failure mapping —
 * is identical regardless of source.
 */
export type BriefSource =
  | {
      kind: 'requester';
      documents: ProjectDocumentRef[];
      text: string;
      followUp: { parentParseId: string; answer: string } | null;
      /** `false` for a draft that must never ask a question; omitted means it may. */
      askFollowUp?: boolean;
    }
  | { kind: 'case'; caseId: string };

const POLL_INTERVAL_MS = 2_000;
/** ~2 min — a ceiling, not a target. LLM structured extraction over a handful of small
 *  documents should resolve in single-digit-to-low-tens of seconds. */
const MAX_POLLS = 60;
const HEADING_STEPS_MS = [0, 5_000, 15_000] as const;

export type BriefGenerationPhase = 'idle' | 'generating' | 'failed';

/**
 * The ONE place a caller reports a `start()` rejection that reached it anyway.
 * `start()` resolves on every EXPECTED failure itself (enqueue failure, a thrown action, a poll
 * error — all land on the `failed` phase); a caller's `.catch()` only exists to report a bug that
 * let a rejection escape that handling, so it reports and does nothing else (no UI state — the
 * phase is already wrong if this ever fires).
 */
export function reportUnexpectedBriefError(error: unknown): void {
  Sentry.captureException(error);
}

/** The one follow-up question a parse came back with; `followUp: null` ⇒ ask the fallback. */
export interface ProjectBriefQuestion {
  parseId: string;
  followUp: ProjectBriefFollowUp | null;
}

export interface UseProjectBriefGenerationOptions {
  onSucceeded: (draft: ProjectBriefDraftPatch) => void;
  /**
   * Called when a parse asks a question instead of drafting; the hook returns to `idle`. A caller
   * with no question view omits it and gets `failed` with reason `needs_detail`.
   */
  onNeedsDetail?: (question: ProjectBriefQuestion) => void;
}

export interface UseProjectBriefGenerationResult {
  phase: BriefGenerationPhase;
  headingIndex: 0 | 1 | 2;
  failureReason: ProjectBriefFailureReason | null;
  /**
   * BAL-589 fix round 4 (X4c) — the `error` string the start action returned alongside
   * `success: false` (the hourly rate limit, the wrong-workspace check), or `null` for every
   * other failure path (a thrown action, a poll failure) where there is no such message. The
   * case mount and the `describe` step show this in place of their generic failure copy.
   */
  startError: string | null;
  start: (source: BriefSource) => Promise<void>;
  dismissFailure: () => void;
  /**
   * ⚠⚠ BAL-254 W2 — ABANDON THE CURRENT GENERATION. Stops the interval AND clears
   * `parseIdRef`, which is what invalidates any poll already in flight (see the generation
   * identity below), then returns the hook to `idle`.
   *
   * Call it whenever the user LEAVES the AI path — "I'll write it myself", or picking the
   * manual card after going Back. `isFlowActive` covers drawer-close and submit, but a user
   * who backs out to `start` and chooses to type the brief by hand is still an active flow, so
   * a late success would write all four AI fields over their hand-typed draft and force-
   * navigate them to `review`. Cancelling is the explicit answer, and it also stops the wasted
   * polling rather than merely ignoring its result.
   */
  cancel: () => void;
}

/**
 * BAL-254 — the async-generation polling hook, shaped on `useCalendarPolling`
 * (`app/(dashboard)/expert/settings/_hooks/use-calendar-polling.ts`): a `setInterval`-driven
 * Server Action poll with an enable flag, a poll cap, and ref-guarded callbacks so re-renders
 * never restart the interval.
 *
 * ⚠ Reopening the drawer after a completed parse does NOT resume polling — `parseId` is
 * component state here, never draft state. Deliberate: a stale result silently overwriting a
 * hand-typed draft would be worse than losing it (§15 edge case).
 *
 * Unmount clears the interval — this is what makes "close the drawer" abort generation
 * client-side with no cancel button (the BullMQ job itself is not cancellable mid-flight and
 * does not need to be, per the design).
 */
export function useProjectBriefGeneration(
  options: UseProjectBriefGenerationOptions
): UseProjectBriefGenerationResult {
  const [phase, setPhase] = useState<BriefGenerationPhase>('idle');
  const [failureReason, setFailureReason] = useState<ProjectBriefFailureReason | null>(null);
  const [startError, setStartError] = useState<string | null>(null);
  const [headingIndex, setHeadingIndex] = useState<0 | 1 | 2>(0);

  const onSucceededRef = useRef(options.onSucceeded);
  onSucceededRef.current = options.onSucceeded;
  const onNeedsDetailRef = useRef(options.onNeedsDetail);
  onNeedsDetailRef.current = options.onNeedsDetail;

  const parseIdRef = useRef<string | null>(null);
  const pollCountRef = useRef(0);
  const intervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  /**
   * ⚠⚠ THE RUN TOKEN. Bumped by every `start()` AND every `cancel()`. `cancel()`
   * only invalidates an ALREADY-INSTALLED interval (via `parseIdRef`) — it does nothing about a
   * `start()` whose action call is still in flight, because that run has not reached the point
   * where it sets `parseIdRef` yet. Without this, closing the drawer mid-start and reopening it
   * let the FIRST (cancelled) start's action resolve late and install its own interval right on
   * top of the second start's, leaking an orphan that polls forever. Every `start()` captures its
   * own token at issue time and bails, installing neither state nor an interval, if the token has
   * moved on by the time its action resolves.
   */
  const runTokenRef = useRef(0);

  const clearPolling = useCallback(() => {
    if (intervalRef.current !== null) {
      clearInterval(intervalRef.current);
      intervalRef.current = null;
    }
    pollCountRef.current = 0;
  }, []);

  useEffect(() => clearPolling, [clearPolling]);

  const dismissFailure = useCallback(() => {
    setPhase('idle');
    setFailureReason(null);
    setStartError(null);
  }, []);

  /** @see UseProjectBriefGenerationResult.cancel */
  const cancel = useCallback(() => {
    // ⚠ Invalidates any `start()` whose action call is still in flight too (not
    // just an already-installed interval, which `parseIdRef` below still covers).
    runTokenRef.current += 1;
    clearPolling();
    // ⚠ CLEARING THE ID IS THE POINT. `clearPolling` only stops FUTURE ticks; the poll whose
    // promise is already in flight still resolves, and its `isCurrentGeneration()` guard is what
    // makes it a no-op. Same mechanism `start` relies on (fix round F4).
    parseIdRef.current = null;
    setPhase('idle');
    setFailureReason(null);
    setStartError(null);
    setHeadingIndex(0);
  }, [clearPolling]);

  /** Applies a poll that reached an outcome. Reads refs and state setters only. */
  const applyOutcome = useCallback(
    (poll: Exclude<ProjectBriefParsePollResult, { status: 'pending' }>) => {
      if (poll.status === 'succeeded') {
        setPhase('idle');
        onSucceededRef.current(poll.draft);
        return;
      }
      if (poll.status === 'needs_detail' && onNeedsDetailRef.current !== undefined) {
        setPhase('idle');
        onNeedsDetailRef.current({ parseId: poll.parseId, followUp: poll.followUp });
        return;
      }
      setPhase('failed');
      setFailureReason(poll.status === 'failed' ? poll.failureReason : 'needs_detail');
    },
    []
  );

  const start = useCallback(
    async (source: BriefSource) => {
      // ⚠ THE RUN TOKEN, captured at issue time. See the ref's own docblock.
      runTokenRef.current += 1;
      const myRunToken = runTokenRef.current;
      clearPolling();
      // ⚠ FIX ROUND F4 — clearing the id, not just the interval, is what INVALIDATES every poll
      // the previous generation already has in flight. See the generation guard below.
      parseIdRef.current = null;
      setPhase('generating');
      setFailureReason(null);
      setStartError(null);
      setHeadingIndex(0);

      let result: StartProjectBriefParseResult;
      try {
        result =
          source.kind === 'requester'
            ? await startProjectBriefParseAction({
                documents: source.documents,
                text: source.text,
                followUp: source.followUp ?? undefined,
                askFollowUp: source.askFollowUp,
              })
            : await startCaseBriefParseAction({ caseId: source.caseId });
      } catch (error) {
        // ⚠ A `cancel()` or a NEWER `start()` superseded this run while the action
        // above was in flight; a stale run must install neither a terminal phase nor an interval.
        if (runTokenRef.current !== myRunToken) return;
        // ⚠⚠ THE PERMANENT SPINNER. This await can THROW, not just
        // resolve unsuccessfully: `withAuth` throws on an expired session, and the repository
        // write throws on a DB error. Without this catch `phase` stayed `'generating'` forever —
        // no interval had been created yet, so `MAX_POLLS` could never rescue it, and the
        // caller's `.catch(() => {})` swallowed the rejection in silence. Every escape has to end
        // at a TERMINAL phase so the error banner renders.
        //
        // ⚠ `Sentry.captureException`, NOT `@/lib/logging` — this is a client component, and the
        // web logger pulls in Pino → `async_hooks` (memory
        // `reference_client_components_cannot_import_web_logger`).
        Sentry.captureException(error);
        setPhase('failed');
        setFailureReason('unknown');
        return;
      }

      // ⚠ Same bail, for the non-throwing path: a cancel/newer-start superseded
      // this run while the action above was in flight.
      if (runTokenRef.current !== myRunToken) return;

      if (!result.success || result.parseId === undefined) {
        setPhase('failed');
        setFailureReason('enqueue_failed');
        setStartError(result.error ?? null);
        return;
      }

      // ⚠⚠ FIX ROUND F4 — THE GENERATION IDENTITY, captured HERE, at issue time. Every poll this
      // interval issues closes over THIS id and compares it against `parseIdRef.current` before
      // touching any state. Without that, a poll left over from a previous generation resolves
      // after a retry/regenerate has already started, calls `clearPolling()` — killing the NEW
      // interval, so the new generation polls exactly once and then hangs — and writes the OLD
      // draft over the new one.
      const parseId = result.parseId;
      parseIdRef.current = parseId;
      pollCountRef.current = 0;

      /** True while `parseId` is still the generation the hook is actually running. */
      const isCurrentGeneration = (): boolean => parseIdRef.current === parseId;

      intervalRef.current = setInterval(() => {
        pollCountRef.current += 1;
        const elapsedMs = pollCountRef.current * POLL_INTERVAL_MS;
        const nextHeadingIndex = HEADING_STEPS_MS.reduce<0 | 1 | 2>((acc, threshold, index) => {
          return elapsedMs >= threshold ? (index as 0 | 1 | 2) : acc;
        }, 0);
        setHeadingIndex(nextHeadingIndex);

        if (pollCountRef.current > MAX_POLLS) {
          clearPolling();
          parseIdRef.current = null;
          setPhase('failed');
          setFailureReason('timed_out');
          return;
        }

        getProjectBriefParseAction({ parseId })
          .then((poll) => {
            if (!isCurrentGeneration()) return;
            if (poll.status === 'pending') return;
            clearPolling();
            parseIdRef.current = null;
            applyOutcome(poll);
          })
          .catch((error: unknown) => {
            if (!isCurrentGeneration()) return;
            Sentry.captureException(error);
            clearPolling();
            parseIdRef.current = null;
            setPhase('failed');
            setFailureReason('unknown');
          });
      }, POLL_INTERVAL_MS);
    },
    [clearPolling, applyOutcome]
  );

  return { phase, headingIndex, failureReason, startError, start, dismissFailure, cancel };
}
