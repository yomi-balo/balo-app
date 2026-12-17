import Image from 'next/image';
import { CLIENT_LOGOS, TESTIMONIALS } from './proof-data';
import { TestimonialCarousel } from './testimonial-carousel';
import './proof.css';

/**
 * BAL-715 — the v4 home's proof section: the "trusted by" logo strip and the testimonial
 * carousel. Server component; the carousel is the only client island.
 *
 * Logos render with explicit intrinsic width/height (no layout shift) and a CSS height from
 * `displayHeight`. The logos are grey marks on transparent, so `.dark .mk4-logo` inverts them.
 */
export function ProofSection(): React.JSX.Element {
  return (
    <section id="proof" className="mk4-proof">
      <div className="mk4-proof-inner">
        <div className="mk4-logo-strip">
          <span className="mk4-logo-label">TRUSTED BY TEAMS AT</span>
          <div className="mk4-logo-row">
            {CLIENT_LOGOS.map((logo) => (
              <Image
                key={logo.slug}
                className="mk4-logo"
                src={logo.src}
                alt={logo.alt}
                width={logo.width}
                height={logo.height}
                style={{ height: logo.displayHeight, width: 'auto' }}
              />
            ))}
          </div>
        </div>
        <TestimonialCarousel heading="What our clients say" testimonials={TESTIMONIALS} />
      </div>
    </section>
  );
}
