import { Check, ShieldCheck } from 'lucide-react';
import { HERO_COPY } from './copy';
import { HeroBriefForm } from './hero-brief-form';

const STEP_CHIPS = ['Agentforce', 'Service Cloud'] as const;

const PROPOSAL_ROWS = [
  { role: 'Agentforce specialist', terms: 'Fixed price' },
  { role: 'Service Cloud architect', terms: 'Time & materials' },
  { role: 'Data Cloud consultant', terms: 'Fixed price' },
] as const;

const DELIVERY_STAGES = [
  { name: 'Design', status: 'Delivered ✓', done: true },
  { name: 'Build', status: 'Delivered ✓', done: true },
  { name: 'Go-live', status: 'Next', done: false },
] as const;

/**
 * BAL-715 — the v4 hero. Server component; the brief form is the only client island. The right
 * column is a three-step illustration: each step's caption is real text in an ordered list, while
 * the mock cards and the orange step numbers are decorative (`aria-hidden`) so a screen reader
 * hears three clean steps instead of invented content.
 */
export function HeroSection(): React.JSX.Element {
  return (
    <section id="hero" className="mk4-hero">
      <div className="mk4-wrap mk4-hero-grid">
        <div className="mk4-hero-copy">
          <span className="mk4-chip">{HERO_COPY.chip}</span>
          <h1 className="mk4-h1">
            {HERO_COPY.headlineLead}
            <span className="mk4-h1-accent">{HERO_COPY.headlineAccent}</span>
          </h1>
          <p className="mk4-lede">{HERO_COPY.sub}</p>
          <HeroBriefForm />
          <ul className="mk4-ticks" role="list">
            {HERO_COPY.ticks.map((tick) => (
              <li key={tick}>
                <Check size={16} strokeWidth={2.5} aria-hidden="true" />
                {tick}
              </li>
            ))}
          </ul>
        </div>

        <ol className="mk4-steps" aria-label="How it works">
          <li className="mk4-step">
            <div className="mk4-step-rail" aria-hidden="true">
              <span className="mk4-step-num">1</span>
              <span className="mk4-step-line" />
            </div>
            <div className="mk4-step-body">
              <div className="mk4-step-caption">You describe the job</div>
              <div className="mk4-mock mk4-mock-brief" aria-hidden="true">
                <div className="mk4-mock-quote">
                  “Get Agentforce live for our service team before Q2.”
                </div>
                <div className="mk4-pill-row">
                  {STEP_CHIPS.map((chip) => (
                    <span key={chip} className="mk4-pill">
                      {chip}
                    </span>
                  ))}
                </div>
              </div>
            </div>
          </li>

          <li className="mk4-step">
            <div className="mk4-step-rail" aria-hidden="true">
              <span className="mk4-step-num">2</span>
              <span className="mk4-step-line" />
            </div>
            <div className="mk4-step-body">
              <div className="mk4-step-caption">Vetted experts send you proposals</div>
              <div className="mk4-mock mk4-mock-proposals" aria-hidden="true">
                <div className="mk4-mock-head">
                  <span className="mk4-mock-count">3 proposals</span>
                  <span className="mk4-pill">in 2 days</span>
                </div>
                {PROPOSAL_ROWS.map((row) => (
                  <div key={row.role} className="mk4-proposal-row">
                    <ShieldCheck size={18} aria-hidden="true" />
                    <span className="mk4-proposal-role">{row.role}</span>
                    <span className="mk4-proposal-terms">{row.terms}</span>
                  </div>
                ))}
              </div>
            </div>
          </li>

          <li className="mk4-step">
            <div className="mk4-step-rail" aria-hidden="true">
              <span className="mk4-step-num">3</span>
            </div>
            <div className="mk4-step-body">
              <div className="mk4-step-caption">
                You pay for the outcome, on terms agreed up front
              </div>
              <div className="mk4-mock mk4-mock-delivery" aria-hidden="true">
                {DELIVERY_STAGES.map((stage) => (
                  <div key={stage.name} className="mk4-stage">
                    <span
                      className={stage.done ? 'mk4-stage-bar mk4-stage-bar--done' : 'mk4-stage-bar'}
                    />
                    <span className="mk4-stage-name">{stage.name}</span>
                    <span className="mk4-stage-status">{stage.status}</span>
                  </div>
                ))}
              </div>
            </div>
          </li>
        </ol>
      </div>
    </section>
  );
}
