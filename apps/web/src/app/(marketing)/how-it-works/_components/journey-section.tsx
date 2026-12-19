import { BIGGER_JOB_COPY, JOURNEY_TITLE, PROJECT_STEPS, QUICK_STEPS } from './copy';
import { ModeTabs } from './mode-tabs';
import { StepList } from './step-list';
import { StartProjectButton } from '../../_shared/start-project-button';

/**
 * BAL-716 — the two-way journey: an h2, then the tabbed step lists. The quick-question panel ends
 * with the "bigger job" card, whose button opens the shared project panel.
 */
export function JourneySection(): React.JSX.Element {
  return (
    <section id="journey" className="mk4-section">
      <div className="mk4-wrap mk4-stack mk4-stack--lg">
        <h2 className="mk4-h2 mk4-hiw-center">{JOURNEY_TITLE}</h2>
        <ModeTabs
          projects={<StepList steps={PROJECT_STEPS} />}
          quick={
            <>
              <StepList steps={QUICK_STEPS} />
              <div className="mk4-hiw-bigger">
                <div>
                  <h3 className="mk4-h3">{BIGGER_JOB_COPY.title}</h3>
                  <p className="mk4-body">{BIGGER_JOB_COPY.body}</p>
                </div>
                <StartProjectButton
                  cta={{ surface: 'page', page: 'how-it-works', placement: 'bigger-job' }}
                  className="mk4-link mk4-hiw-linkbtn"
                  withArrow
                />
              </div>
            </>
          }
        />
      </div>
    </section>
  );
}
