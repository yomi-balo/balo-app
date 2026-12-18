'use client';

import { createContext, useContext, useMemo } from 'react';
import type { ProjectRequestSeed } from '@/components/balo/project-request/panel';
import { useHomeProjectPanel } from '../_home/use-home-project-panel';

interface HomePanelContextValue {
  /** Opens the shared project panel, optionally seeded. Never tracks: each caller fires its own event. */
  readonly open: (seed?: ProjectRequestSeed) => void;
  readonly isLoggedIn: boolean;
}

const HomePanelContext = createContext<HomePanelContextValue | null>(null);

interface HomePanelProviderProps {
  readonly isLoggedIn: boolean;
  readonly children: React.ReactNode;
}

/**
 * BAL-715 — the ONE project-panel host for the whole v4 home. The hero form and both
 * "Start a project" buttons call `useHomePanel().open`, so a draft started from any of them is
 * the draft every one of them reopens after sign-in.
 *
 * ⚠ `useHomeProjectPanel` consumes the pending-draft marker on mount; a second host on the same
 * page would consume it twice and open two panels. Mount this once, at the page root.
 */
export function HomePanelProvider({
  isLoggedIn,
  children,
}: Readonly<HomePanelProviderProps>): React.JSX.Element {
  const { open, panel } = useHomeProjectPanel({ isLoggedIn });
  const value = useMemo(() => ({ open, isLoggedIn }), [open, isLoggedIn]);

  return (
    <HomePanelContext.Provider value={value}>
      {children}
      {panel}
    </HomePanelContext.Provider>
  );
}

export function useHomePanel(): HomePanelContextValue {
  const value = useContext(HomePanelContext);
  if (value === null) {
    throw new Error('useHomePanel must be used inside <HomePanelProvider>');
  }
  return value;
}
