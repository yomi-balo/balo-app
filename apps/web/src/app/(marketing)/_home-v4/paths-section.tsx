import { ArrowRight } from 'lucide-react';
import { CtaLink } from '../_home/cta-link';
import { PATHS } from './copy';

/** BAL-715 — three audience paths: a quick question, a Salesforce AE, an expert. */
export function PathsSection(): React.JSX.Element {
  return (
    <section id="paths" className="mk4-section mk4-section--paths">
      <div className="mk4-wrap mk4-card-row">
        {PATHS.map((path) => (
          <CtaLink
            key={path.title}
            homeVersion="v4"
            placement="paths"
            label={path.cta}
            href={path.href}
            className={`mk4-path mk4-path--${path.tone}`}
          >
            <h3 className="mk4-path-title">{path.title}</h3>
            <p className="mk4-path-body">{path.body}</p>
            <span className="mk4-path-cta">
              {path.cta}
              <ArrowRight size={16} aria-hidden="true" />
            </span>
          </CtaLink>
        ))}
      </div>
    </section>
  );
}
