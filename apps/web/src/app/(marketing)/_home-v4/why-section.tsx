import { WHY_BAND, WHY_STATS } from './copy';

/** BAL-715 — "Best experts. Fastest start. No overhead." Three stats and the full-width band. */
export function WhySection(): React.JSX.Element {
  return (
    <section id="why" className="mk4-section mk4-section--why">
      <div className="mk4-wrap mk4-stack">
        <h2 className="mk4-h2">Best experts. Fastest start. No overhead.</h2>
        <div className="mk4-card-row">
          {WHY_STATS.map((item) => (
            <div key={item.stat} className="mk4-stat-card">
              <div className="mk4-stat">{item.stat}</div>
              <p className="mk4-stat-body">{item.body}</p>
            </div>
          ))}
          <div className="mk4-stat-card mk4-stat-card--band">
            <div className="mk4-band-title">{WHY_BAND.title}</div>
            <p className="mk4-stat-body mk4-band-body">{WHY_BAND.body}</p>
          </div>
        </div>
      </div>
    </section>
  );
}
