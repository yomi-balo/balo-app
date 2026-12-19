'use client';

import { useCallback, useId, useRef, useState } from 'react';
import type { KeyboardEvent } from 'react';
import type { MarketingPageMode } from '@/lib/analytics';
import { useMarketingPageTracking } from '@/components/marketing/use-marketing-page-tracking';
import { MODES_ARIA_LABEL, MODE_HINTS, MODE_LABELS } from './copy';

const MODES: readonly MarketingPageMode[] = ['projects', 'quick'];

interface ModeTabsProps {
  readonly projects: React.ReactNode;
  readonly quick: React.ReactNode;
}

/** The mode a navigation key lands on, or `null` for any other key. Arrows wrap; Home/End jump. */
function targetMode(key: string, current: MarketingPageMode): MarketingPageMode | null {
  const index = MODES.indexOf(current);
  const last = MODES.length - 1;
  switch (key) {
    case 'ArrowRight':
      return MODES[index === last ? 0 : index + 1] ?? null;
    case 'ArrowLeft':
      return MODES[index === 0 ? last : index - 1] ?? null;
    case 'Home':
      return MODES[0] ?? null;
    case 'End':
      return MODES[last] ?? null;
    default:
      return null;
  }
}

/**
 * BAL-716 — the "Run a project" / "Ask a quick question" switch: an ARIA tablist with roving
 * `tabIndex` and automatic activation (selection follows focus). Both panels are in the DOM so the
 * server render and crawlers see every step; the inactive one is `hidden`. Reports
 * `marketing_page_mode_switched` only on a real change.
 */
export function ModeTabs({ projects, quick }: Readonly<ModeTabsProps>): React.JSX.Element {
  const baseId = useId();
  const [mode, setMode] = useState<MarketingPageMode>('projects');
  const tabRefs = useRef<Partial<Record<MarketingPageMode, HTMLButtonElement | null>>>({});
  const tracking = useMarketingPageTracking('how-it-works');

  const select = useCallback(
    (next: MarketingPageMode) => {
      if (next === mode) return;
      setMode(next);
      tracking.modeSwitched(next);
    },
    [mode, tracking]
  );

  const handleKeyDown = useCallback(
    (event: KeyboardEvent<HTMLButtonElement>) => {
      const next = targetMode(event.key, mode);
      if (next === null) return;
      event.preventDefault();
      select(next);
      tabRefs.current[next]?.focus();
    },
    [mode, select]
  );

  const panels: Readonly<Record<MarketingPageMode, React.ReactNode>> = { projects, quick };

  return (
    <div className="mk4-hiw-modes">
      <div className="mk4-hiw-modes-head">
        <div role="tablist" aria-label={MODES_ARIA_LABEL} className="mk4-hiw-tablist">
          {MODES.map((m) => (
            <button
              key={m}
              ref={(el) => {
                tabRefs.current[m] = el;
              }}
              type="button"
              role="tab"
              id={`${baseId}-tab-${m}`}
              aria-controls={`${baseId}-panel-${m}`}
              aria-selected={mode === m}
              tabIndex={mode === m ? 0 : -1}
              className="mk4-hiw-tab"
              onClick={() => {
                select(m);
              }}
              onKeyDown={handleKeyDown}
            >
              {MODE_LABELS[m]}
            </button>
          ))}
        </div>
        <p className="mk4-hiw-hint">{MODE_HINTS[mode]}</p>
      </div>
      {MODES.map((m) => (
        <div
          key={m}
          role="tabpanel"
          id={`${baseId}-panel-${m}`}
          aria-labelledby={`${baseId}-tab-${m}`}
          tabIndex={0}
          hidden={mode !== m}
          className="mk4-hiw-panel"
        >
          {panels[m]}
        </div>
      ))}
    </div>
  );
}
