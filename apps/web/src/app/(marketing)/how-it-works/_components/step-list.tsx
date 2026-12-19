import type { JourneyStep } from './copy';
import { STEP_MOCKS } from './step-mocks';

interface StepListProps {
  readonly steps: readonly JourneyStep[];
}

/**
 * BAL-716 — one tab's ordered journey. Rows alternate copy/stage; the orange number badge and the
 * product mock are decorative (`aria-hidden`), so a screen reader hears the list's own numbering
 * and each step's real text. `role="list"` keeps those semantics under `list-style: none` (VoiceOver
 * drops them otherwise). Server component.
 */
export function StepList({ steps }: Readonly<StepListProps>): React.JSX.Element {
  return (
    <ol className="mk4-hiw-steps" role="list">
      {steps.map((step, index) => {
        const Mock = STEP_MOCKS[step.mock];
        return (
          <li key={step.title} className="mk4-hiw-step" data-reverse={index % 2 === 1}>
            <div className="mk4-hiw-step-copy">
              <span className="mk4-hiw-step-num" aria-hidden="true">
                {index + 1}
              </span>
              <h3 className="mk4-hiw-step-title">{step.title}</h3>
              <p className="mk4-hiw-step-body">{step.body}</p>
              <div className="mk4-pill-row">
                {step.chips.map((chip) => (
                  <span key={chip} className="mk4-pill">
                    {chip}
                  </span>
                ))}
              </div>
            </div>
            <div className="mk4-hiw-stage" aria-hidden="true">
              <Mock />
            </div>
          </li>
        );
      })}
    </ol>
  );
}
