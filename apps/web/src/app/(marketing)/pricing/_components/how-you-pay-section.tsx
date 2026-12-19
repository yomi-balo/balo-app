import { Briefcase, MessageSquare } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { PAY_CARDS, PAY_HEADING, type PayCardIcon } from './copy';

const ICONS: Record<PayCardIcon, LucideIcon> = {
  projects: Briefcase,
  quick: MessageSquare,
};

/** BAL-716 — the two ways to pay, as flat cards with chips. Server component. */
export function HowYouPaySection(): React.JSX.Element {
  return (
    <section className="mk4-section mk4-section--alt">
      <div className="mk4-wrap mk4-stack">
        <h2 className="mk4-h2 mk4-pr-center">{PAY_HEADING}</h2>
        <div className="mk4-card-row">
          {PAY_CARDS.map((card) => {
            const Icon = ICONS[card.icon];
            return (
              <article key={card.title} className="mk4-pr-card">
                <div className="mk4-pr-card-head">
                  <span className="mk4-icon-tile">
                    <Icon size={22} aria-hidden="true" />
                  </span>
                  <h3 className="mk4-pr-card-title">{card.title}</h3>
                </div>
                <p className="mk4-body mk4-pr-card-body">{card.body}</p>
                <ul className="mk4-pill-row mk4-pr-chips" role="list">
                  {card.chips.map((chip) => (
                    <li key={chip} className="mk4-pill">
                      {chip}
                    </li>
                  ))}
                </ul>
              </article>
            );
          })}
        </div>
      </div>
    </section>
  );
}
