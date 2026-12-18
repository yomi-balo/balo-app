import { HOW_STEPS } from './copy';
import { StartProjectButton } from '../_shared/start-project-button';

/** BAL-715 — the navy "From brief to delivered in four steps." band. */
export function HowItWorksSection(): React.JSX.Element {
  return (
    <section id="how-it-works" className="mk4-section mk4-navy">
      <div className="mk4-wrap mk4-stack mk4-stack--lg">
        <h2 className="mk4-h2 mk4-navy-title">From brief to delivered in four steps.</h2>
        <ol className="mk4-how-row">
          {HOW_STEPS.map((step, index) => (
            <li key={step.title} className="mk4-how-step">
              <span className="mk4-how-num" aria-hidden="true">
                {index + 1}
              </span>
              <h3 className="mk4-how-title">{step.title}</h3>
              <p className="mk4-how-body">{step.body}</p>
            </li>
          ))}
        </ol>
        <div>
          <StartProjectButton
            cta={{ surface: 'home', placement: 'how-it-works' }}
            className="mk4-btn mk4-btn-white"
          />
        </div>
      </div>
    </section>
  );
}
