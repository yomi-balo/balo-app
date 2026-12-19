import { HELP_AREAS, PRODUCTS, WHO_COPY } from './copy';

interface ChipGroupProps {
  readonly id: string;
  readonly label: string;
  readonly items: readonly string[];
}

function ChipGroup({ id, label, items }: Readonly<ChipGroupProps>): React.JSX.Element {
  return (
    <div className="mk4-fe-group">
      <span id={id} className="mk4-fe-group-label">
        {label}
      </span>
      <ul className="mk4-fe-chips" role="list" aria-labelledby={id}>
        {items.map((item) => (
          <li key={item} className="mk4-fe-chip">
            {item}
          </li>
        ))}
      </ul>
    </div>
  );
}

/** BAL-716 — "Who we look for": the products and the ways an expert helps, as labelled chip lists. */
export function WhoWeLookForSection(): React.JSX.Element {
  return (
    <section className="mk4-section">
      <div className="mk4-wrap mk4-fe-who">
        <div className="mk4-fe-who-copy">
          <h2 className="mk4-h2">{WHO_COPY.heading}</h2>
          <p className="mk4-body mk4-fe-who-sub">{WHO_COPY.sub}</p>
        </div>
        <div className="mk4-fe-who-panel">
          <ChipGroup id="fe-products-label" label={WHO_COPY.productsLabel} items={PRODUCTS} />
          <ChipGroup id="fe-help-label" label={WHO_COPY.helpLabel} items={HELP_AREAS} />
        </div>
      </div>
    </section>
  );
}
