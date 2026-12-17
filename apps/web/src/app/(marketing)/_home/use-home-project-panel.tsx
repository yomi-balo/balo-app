'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import { consumePendingHomeProject } from '@/lib/marketing/pending-home-project';
import type { ProjectRequestSeed } from '@/components/balo/project-request/panel';

/**
 * BAL-582 §1 — lazy, `ssr: false`: keeps Tiptap and the whole `ProjectRequestPanel` tree out of
 * the marketing home's initial bundle, and keeps `useAuthModal` out of every test that never
 * actually opens the panel. Mounted only while the host's state is non-null; renders no DOM of
 * its own until then.
 */
const HomeProjectPanel = dynamic(
  () => import('./home-project-panel').then((m) => m.HomeProjectPanel),
  { ssr: false }
);

/** State for the (lazily mounted) home project panel. `null` = never opened. */
interface HomePanelState {
  open: boolean;
  seed?: ProjectRequestSeed;
  resume: boolean;
}

export interface UseHomeProjectPanelOptions {
  /** Whether the visitor is signed in; drives the panel's auth gate and the resume effect. */
  readonly isLoggedIn: boolean;
  /**
   * Called once when a pending-draft marker is consumed for a signed-in visitor, right before the
   * panel reopens on the saved draft. v3's hero uses it to switch to project mode.
   */
  readonly onResume?: () => void;
}

export interface HomeProjectPanelHost {
  /** Opens the panel, optionally seeded. Never tracks: each caller fires its own event. */
  readonly open: (seed?: ProjectRequestSeed) => void;
  /** The panel element to render, or `null` until the first open. */
  readonly panel: React.JSX.Element | null;
}

/**
 * Warms the panel chunk ahead of an actual click, once a surface signals real intent. A failed
 * prefetch is harmless: the real mount re-requests the chunk.
 */
export function prefetchHomeProjectPanel(): void {
  import('./home-project-panel').catch(() => {});
}

/**
 * BAL-715 — the home page's project-panel host, extracted from `hero-search.tsx` so the v3 hero
 * and the v4 tree share one implementation. Owns the lazy panel, its open state, and the
 * resume-after-sign-in effect that consumes the pending-draft marker (`onAuthRequired` and the
 * marker write stay in `home-project-panel.tsx`).
 *
 * ⚠ Mount ONCE per page. A second host would consume the marker twice and open two panels.
 */
export function useHomeProjectPanel({
  isLoggedIn,
  onResume,
}: UseHomeProjectPanelOptions): HomeProjectPanelHost {
  const [state, setState] = useState<HomePanelState | null>(null);

  // Latest-value ref so an inline `onResume` never retriggers the effect below.
  const onResumeRef = useRef(onResume);
  useEffect(() => {
    onResumeRef.current = onResume;
  }, [onResume]);

  /**
   * A signed-in visitor whose sign-up/onboarding started from the home page is sent back here
   * with the marker still set (BAL-582). Consuming it reopens the panel on the saved draft. After
   * an in-place sign-in the panel is already open, so this effect only consumes the marker.
   */
  useEffect(() => {
    if (!isLoggedIn) return;
    if (!consumePendingHomeProject()) return;
    onResumeRef.current?.();
    setState({ open: true, seed: undefined, resume: true });
  }, [isLoggedIn]);

  const open = useCallback((seed?: ProjectRequestSeed) => {
    setState({ open: true, seed, resume: false });
  }, []);

  const handleClose = useCallback(() => {
    setState((prev) => (prev === null ? prev : { ...prev, open: false, resume: false }));
  }, []);

  const panel =
    state === null ? null : (
      <HomeProjectPanel
        open={state.open}
        onClose={handleClose}
        seed={state.seed}
        resumeDraft={state.resume}
        isLoggedIn={isLoggedIn}
      />
    );

  return { open, panel };
}
