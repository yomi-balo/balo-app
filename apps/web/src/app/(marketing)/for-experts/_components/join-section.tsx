import { MarketingPageLink } from '../../_shared/marketing-page-link';
import { APPLY_HREF, JOIN_COPY, JOIN_STEPS } from './copy';

/**
 * BAL-716 — "Four steps to your first project." The `#join` anchor is the target of the hero's
 * "How joining works" link. Step numbers are decorative (`aria-hidden`): the list conveys the
 * order (`role="list"` restores the semantics `list-style: none` drops in VoiceOver). Server component.
 */
export function JoinSection(): React.JSX.Element {
  return (
    <section id="join" className="mk4-section mk4-navy">
      <div className="mk4-wrap mk4-stack mk4-stack--lg">
        <div className="mk4-head">
          <h2 className="mk4-h2 mk4-navy-title">{JOIN_COPY.heading}</h2>
          <p className="mk4-fe-navy-note">{JOIN_COPY.note}</p>
        </div>
        <ol className="mk4-fe-steps" role="list">
          {JOIN_STEPS.map((step, index) => (
            <li key={step.title} className="mk4-fe-step">
              <span className="mk4-fe-step-num" aria-hidden="true">
                {index + 1}
              </span>
              <h3 className="mk4-fe-step-title">{step.title}</h3>
              <p className="mk4-fe-step-body">{step.body}</p>
            </li>
          ))}
        </ol>
        <div>
          <MarketingPageLink
            page="for-experts"
            placement="steps"
            label={JOIN_COPY.applyLabel}
            href={APPLY_HREF}
            className="mk4-btn mk4-btn-white"
          >
            {JOIN_COPY.applyLabel}
          </MarketingPageLink>
        </div>
      </div>
    </section>
  );
}
