'use client';

import { useCallback } from 'react';
import type { MarketingHomeCtaPlacement } from '@/lib/analytics';
import { useMarketingHomeTracking } from '@/components/marketing/use-marketing-home-tracking';
import { prefetchHomeProjectPanel } from '../_home/use-home-project-panel';
import { useHomePanel } from './home-panel-provider';

const LABEL = 'Start a project';

interface StartProjectButtonProps {
  /** The two v4 sections that draw a "Start a project" button; each is that placement's live emitter. */
  readonly placement: Extract<MarketingHomeCtaPlacement, 'how-it-works' | 'final'>;
  readonly className?: string;
}

/**
 * BAL-715 — "Start a project": opens the shared project panel (no seed) and reports
 * `marketing_home_cta_clicked{placement,label}`. A `<button>`, not a link: it never navigates.
 */
export function StartProjectButton({
  placement,
  className,
}: Readonly<StartProjectButtonProps>): React.JSX.Element {
  const { open } = useHomePanel();
  const tracking = useMarketingHomeTracking('v4');

  const handleClick = useCallback(() => {
    tracking.ctaClicked(placement, LABEL);
    open();
  }, [tracking, placement, open]);

  return (
    <button
      type="button"
      className={className}
      onClick={handleClick}
      onPointerEnter={prefetchHomeProjectPanel}
      onFocus={prefetchHomeProjectPanel}
    >
      {LABEL}
    </button>
  );
}
