import { ArrowRight } from 'lucide-react';
import { CtaLink } from '../_home/cta-link';
import { PACKAGES } from './copy';

/**
 * BAL-715 — "Not sure where to start?" Package cards. Every card and "All packages" is a
 * `placement="packages"` CtaLink labelled with its title. Prices are `null` until MJ sets them
 * (TODO(MJ)), so a card ends "Explore →"; no price placeholder ever ships.
 */
export function PackagesSection(): React.JSX.Element {
  return (
    <section id="packages" className="mk4-section mk4-section--packages">
      <div className="mk4-wrap mk4-stack">
        <div className="mk4-head">
          <h2 className="mk4-h2">Not sure where to start?</h2>
          <CtaLink
            homeVersion="v4"
            placement="packages"
            label="All packages"
            href="/experts"
            className="mk4-link"
          >
            All packages
            <ArrowRight size={16} aria-hidden="true" />
          </CtaLink>
        </div>
        <div className="mk4-card-row">
          {PACKAGES.map(({ icon: Icon, title, body, href, price, startHere }) => (
            <CtaLink
              key={title}
              homeVersion="v4"
              placement="packages"
              label={title}
              href={href}
              className={startHere ? 'mk4-pkg mk4-pkg--start' : 'mk4-pkg'}
            >
              {startHere ? <span className="mk4-start-chip">Start here</span> : null}
              {Icon === null ? null : (
                <span className="mk4-icon-tile mk4-icon-tile--sm">
                  <Icon size={18} aria-hidden="true" />
                </span>
              )}
              <h3 className="mk4-pkg-title">{title}</h3>
              <p className="mk4-body mk4-pkg-body">{body}</p>
              <span className="mk4-pkg-price">
                {price === null ? 'Explore' : price}
                <ArrowRight size={14} aria-hidden="true" />
              </span>
            </CtaLink>
          ))}
        </div>
      </div>
    </section>
  );
}
