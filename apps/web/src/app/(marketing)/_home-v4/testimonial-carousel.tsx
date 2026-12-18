'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { CSSProperties } from 'react';
import Image from 'next/image';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useIsMobile } from '@/hooks/use-mobile';
import { useMarketingReducedMotion } from '@/components/marketing/motion/use-reduced-motion';
import { useMarketingHomeTracking } from '@/components/marketing/use-marketing-home-tracking';
import type { MarketingHomeTestimonialControl } from '@/lib/analytics';
import type { Testimonial } from './proof-data';
import './proof.css';

/** Below this viewport width the carousel shows one card at a time (the reference's 720px break). */
const MOBILE_BREAKPOINT_PX = 720;
const CARDS_PER_VIEW_DESKTOP = 3;
const CARDS_PER_VIEW_MOBILE = 1;

interface TestimonialCarouselProps {
  readonly heading: string;
  readonly testimonials: readonly Testimonial[];
}

/**
 * BAL-715 — the v4 home's testimonial carousel. Manual only (no autoplay): prev/next buttons,
 * one dot per reachable position, and ArrowLeft/ArrowRight. 3-up on desktop, 1-up below 720px.
 *
 * Every card stays mounted and none is `aria-hidden`; the track just translates, so assistive
 * tech and crawlers see all five quotes whichever position is showing. The position is exposed
 * to CSS through `--mk4-t-index`; cards-per-view (`--mk4-t-per`) is set by a CSS media query in
 * `proof.css`, so the server-rendered first paint is already 1-up on phones. `useIsMobile` only
 * feeds the index maths and must use the same break (below 720px = 1-up).
 *
 * The visible index is derived (`Math.min(index, maxIndex)`) so a resize from 1-up to 3-up
 * never leaves the track past its last reachable position.
 */
export function TestimonialCarousel({
  heading,
  testimonials,
}: Readonly<TestimonialCarouselProps>): React.JSX.Element {
  const isMobile = useIsMobile(MOBILE_BREAKPOINT_PX);
  const reducedMotion = useMarketingReducedMotion();
  const tracking = useMarketingHomeTracking('v4');
  const [index, setIndex] = useState(0);
  const regionRef = useRef<HTMLElement>(null);

  const perView = isMobile ? CARDS_PER_VIEW_MOBILE : CARDS_PER_VIEW_DESKTOP;
  const maxIndex = Math.max(0, testimonials.length - perView);
  const current = Math.min(index, maxIndex);

  const goTo = useCallback(
    (control: MarketingHomeTestimonialControl, target: number): void => {
      const next = Math.min(Math.max(target, 0), maxIndex);
      if (next === current) return;
      setIndex(next);
      tracking.testimonialsNavigated(control, next);
    },
    [current, maxIndex, tracking]
  );

  const handlePrev = useCallback((): void => goTo('prev', current - 1), [goTo, current]);
  const handleNext = useCallback((): void => goTo('next', current + 1), [goTo, current]);

  // A native listener (not a JSX `onKeyDown`): the carousel region itself is not interactive, and
  // the arrow keys are a shortcut for keyboard focus anywhere inside it.
  useEffect(() => {
    const region = regionRef.current;
    if (region === null) return undefined;

    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'ArrowLeft') goTo('prev', current - 1);
      if (event.key === 'ArrowRight') goTo('next', current + 1);
    };

    region.addEventListener('keydown', handleKeyDown);
    return () => region.removeEventListener('keydown', handleKeyDown);
  }, [goTo, current]);

  const trackStyle = { '--mk4-t-index': current } as CSSProperties;
  const trackClassName = reducedMotion ? 'mk4-t-track' : 'mk4-t-track mk4-t-track--animated';

  return (
    <section
      ref={regionRef}
      aria-roledescription="carousel"
      aria-label="Client testimonials"
      className="mk4-t"
    >
      <div className="mk4-t-head">
        <h2 className="mk4-t-title">{heading}</h2>
        <div className="mk4-t-arrows">
          <button
            type="button"
            className="mk4-t-arrow"
            aria-label="Previous testimonials"
            aria-disabled={current === 0}
            onClick={handlePrev}
          >
            <ChevronLeft size={18} aria-hidden="true" />
          </button>
          <button
            type="button"
            className="mk4-t-arrow"
            aria-label="Next testimonials"
            aria-disabled={current === maxIndex}
            onClick={handleNext}
          >
            <ChevronRight size={18} aria-hidden="true" />
          </button>
        </div>
      </div>

      <div className="mk4-t-viewport">
        <div className={trackClassName} style={trackStyle}>
          {testimonials.map((t) => (
            <figure key={t.id} className="mk4-t-card">
              <div className="mk4-t-logo">
                <Image
                  className="mk4-logo"
                  src={t.logo.src}
                  alt={t.logo.alt}
                  width={t.logo.width}
                  height={t.logo.height}
                  style={{ height: t.logo.displayHeight, width: 'auto' }}
                />
              </div>
              <div className="mk4-quote-mark" aria-hidden="true">
                “
              </div>
              <blockquote className="mk4-t-quote">{t.quote}</blockquote>
              <figcaption className="mk4-t-foot">
                <div>
                  <div className="mk4-t-name">{t.name}</div>
                  <div className="mk4-t-company">{t.company}</div>
                </div>
                <span className="mk4-t-chip">{t.chip}</span>
              </figcaption>
            </figure>
          ))}
        </div>
      </div>

      <div className="mk4-t-dots">
        {testimonials.slice(0, maxIndex + 1).map((t, position) => (
          <button
            key={t.id}
            type="button"
            className="mk4-t-dot"
            aria-label={`Show testimonials from ${position + 1}`}
            aria-current={position === current ? 'true' : undefined}
            onClick={() => goTo('dot', position)}
          />
        ))}
      </div>
    </section>
  );
}
