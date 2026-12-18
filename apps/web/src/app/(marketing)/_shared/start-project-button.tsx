'use client';

import { useCallback } from 'react';
import { ArrowRight } from 'lucide-react';
import type {
  MarketingHomeCtaPlacement,
  MarketingPage,
  MarketingPageCtaPlacement,
} from '@/lib/analytics';
import { useMarketingHomeTracking } from '@/components/marketing/use-marketing-home-tracking';
import { useMarketingPageTracking } from '@/components/marketing/use-marketing-page-tracking';
import { prefetchHomeProjectPanel } from '../_home/use-home-project-panel';
import { useHomePanel } from './home-panel-provider';

const LABEL = 'Start a project';

/**
 * Which analytics event a click reports. A serializable discriminated union (not a callback) so
 * server components can pass it: `'home'` keeps `marketing_home_cta_clicked{placement,label,
 * home_version:'v4'}` byte-identical, `'page'` reports `marketing_page_cta_clicked`.
 */
export type StartProjectCta =
  | {
      readonly surface: 'home';
      /** The two v4 sections that draw a "Start a project" button; each is that placement's live emitter. */
      readonly placement: Extract<MarketingHomeCtaPlacement, 'how-it-works' | 'final'>;
    }
  | {
      readonly surface: 'page';
      readonly page: MarketingPage;
      readonly placement: MarketingPageCtaPlacement;
    };

interface StartProjectButtonProps {
  readonly cta: StartProjectCta;
  readonly className?: string;
  /** Draws a trailing arrow (decorative; never part of the tracked label). */
  readonly withArrow?: boolean;
}

interface PanelButtonProps {
  readonly onTrack: () => void;
  readonly className?: string;
  readonly withArrow?: boolean;
}

/** The button itself: opens the shared panel unseeded after reporting the click. A `<button>`, never a link. */
function PanelButton({
  onTrack,
  className,
  withArrow = false,
}: Readonly<PanelButtonProps>): React.JSX.Element {
  const { open } = useHomePanel();

  const handleClick = useCallback(() => {
    onTrack();
    open();
  }, [onTrack, open]);

  return (
    <button
      type="button"
      className={className}
      onClick={handleClick}
      onPointerEnter={prefetchHomeProjectPanel}
      onFocus={prefetchHomeProjectPanel}
    >
      {LABEL}
      {withArrow ? <ArrowRight size={16} aria-hidden="true" /> : null}
    </button>
  );
}

function HomeStartProjectButton({
  placement,
  className,
  withArrow,
}: Readonly<{
  placement: Extract<StartProjectCta, { surface: 'home' }>['placement'];
  className?: string;
  withArrow?: boolean;
}>): React.JSX.Element {
  const tracking = useMarketingHomeTracking('v4');
  const onTrack = useCallback(() => {
    tracking.ctaClicked(placement, LABEL);
  }, [tracking, placement]);

  return <PanelButton onTrack={onTrack} className={className} withArrow={withArrow} />;
}

function PageStartProjectButton({
  page,
  placement,
  className,
  withArrow,
}: Readonly<{
  page: MarketingPage;
  placement: MarketingPageCtaPlacement;
  className?: string;
  withArrow?: boolean;
}>): React.JSX.Element {
  const tracking = useMarketingPageTracking(page);
  const onTrack = useCallback(() => {
    tracking.ctaClicked(placement, LABEL);
  }, [tracking, placement]);

  return <PanelButton onTrack={onTrack} className={className} withArrow={withArrow} />;
}

/**
 * BAL-715 / BAL-716 — "Start a project": opens the shared project panel (no seed) and reports the
 * click through the surface's own tracking hook. Each surface mounts exactly one hook.
 */
export function StartProjectButton({
  cta,
  className,
  withArrow,
}: Readonly<StartProjectButtonProps>): React.JSX.Element {
  if (cta.surface === 'home') {
    return (
      <HomeStartProjectButton
        placement={cta.placement}
        className={className}
        withArrow={withArrow}
      />
    );
  }
  return (
    <PageStartProjectButton
      page={cta.page}
      placement={cta.placement}
      className={className}
      withArrow={withArrow}
    />
  );
}
