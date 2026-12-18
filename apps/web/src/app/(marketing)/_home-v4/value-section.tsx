import { VALUE_CARDS } from './copy';

/** BAL-715 — "Paying for all of Salesforce? Get all of it." Six flat problem cards. */
export function ValueSection(): React.JSX.Element {
  return (
    <section id="value" className="mk4-section mk4-section--alt">
      <div className="mk4-wrap mk4-stack">
        <h2 className="mk4-h2">Paying for all of Salesforce? Get all of it.</h2>
        <div className="mk4-card-row">
          {VALUE_CARDS.map(({ icon: Icon, title, body }) => (
            <div key={title} className="mk4-value-card">
              <span className="mk4-icon-tile">
                <Icon size={22} aria-hidden="true" />
              </span>
              <div>
                <h3 className="mk4-h3">{title}</h3>
                <p className="mk4-body">{body}</p>
              </div>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
