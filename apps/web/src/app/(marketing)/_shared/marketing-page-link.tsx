'use client';

import { useCallback } from 'react';
import Link from 'next/link';
import type { MarketingPage, MarketingPageCtaPlacement } from '@/lib/analytics';
import { useMarketingPageTracking } from '@/components/marketing/use-marketing-page-tracking';

interface MarketingPageLinkProps {
  readonly page: MarketingPage;
  readonly placement: MarketingPageCtaPlacement;
  /** The tracked label: the visible text, without any arrow. */
  readonly label: string;
  readonly href: string;
  readonly className?: string;
  readonly children: React.ReactNode;
}

/**
 * BAL-716 — the ONE `<Link>` every tracked CTA on the marketing content pages renders through
 * (the home keeps `CtaLink`). Fires `marketing_page_cta_clicked{page,placement,label}` via
 * `useMarketingPageTracking` before navigating — a page never calls `track()` directly. A plain
 * `<Link>`: every visual class (`mk4-btn`, `mk4-link`, …) comes from the page sheets via
 * `className`.
 */
export function MarketingPageLink({
  page,
  placement,
  label,
  href,
  className,
  children,
}: Readonly<MarketingPageLinkProps>): React.JSX.Element {
  const tracking = useMarketingPageTracking(page);

  const handleClick = useCallback(() => {
    tracking.ctaClicked(placement, label);
  }, [tracking, placement, label]);

  return (
    <Link href={href} className={className} onClick={handleClick}>
      {children}
    </Link>
  );
}
