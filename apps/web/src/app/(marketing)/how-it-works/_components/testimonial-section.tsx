import Image from 'next/image';
import { TESTIMONIALS } from '../../_home-v4/proof-data';
import { TESTIMONIAL_ID } from './copy';

/**
 * BAL-716 — the single LEAP Legal Software quote, from the home's proof data (the one source of
 * truth for client quotes). Renders nothing if the entry is ever removed; the page test pins that
 * it renders today. The quote mark is decorative.
 */
export function TestimonialSection(): React.JSX.Element | null {
  const testimonial = TESTIMONIALS.find((t) => t.id === TESTIMONIAL_ID);
  if (testimonial === undefined) return null;
  const { logo, quote, name, company, chip } = testimonial;

  return (
    <section className="mk4-section">
      <figure className="mk4-wrap mk4-hiw-quote">
        <Image
          src={logo.src}
          alt={logo.alt}
          width={logo.width}
          height={logo.height}
          style={{ height: logo.displayHeight, width: 'auto' }}
        />
        <div className="mk4-hiw-quote-mark" aria-hidden="true">
          “
        </div>
        <blockquote className="mk4-hiw-quote-text">{quote}</blockquote>
        <figcaption className="mk4-hiw-quote-foot">
          <span className="mk4-hiw-quote-name">{name}</span>
          <span aria-hidden="true">·</span>
          <span>{company}</span>
          <span className="mk4-pill">{chip}</span>
        </figcaption>
      </figure>
    </section>
  );
}
