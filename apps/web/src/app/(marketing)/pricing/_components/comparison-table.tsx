import { COMPARISON, COMPARISON_HEADING } from './copy';

const [LABEL_COLUMN, AGENCY_COLUMN, BALO_COLUMN] = COMPARISON.columns;

/**
 * BAL-716 — how Balo compares with a typical agency. A real `<table>`: the caption is visually
 * hidden, the first column header is hidden text (the reference's), and each row leads with a
 * `th scope="row"`. Below 720px the table is restyled to `display: block`, which strips native table
 * semantics in Safari, so every element also carries its explicit ARIA role. Every `td` carries `data-label` (its column header) so the phone layout can
 * restack each row into a card and still say which column a value belongs to. Server component.
 */
export function ComparisonTable(): React.JSX.Element {
  return (
    <section className="mk4-section">
      <div className="mk4-wrap mk4-stack">
        <div className="mk4-pr-head">
          <h2 className="mk4-h2">{COMPARISON_HEADING.title}</h2>
          <p className="mk4-lede mk4-pr-sub">{COMPARISON_HEADING.sub}</p>
        </div>
        <div className="mk4-cmp-wrap">
          <table className="mk4-cmp" role="table">
            <caption className="mk4-pr-sr">{COMPARISON_HEADING.caption}</caption>
            <thead role="rowgroup">
              <tr role="row">
                <th scope="col" role="columnheader" className="mk4-cmp-col">
                  <span className="mk4-pr-sr">{LABEL_COLUMN}</span>
                </th>
                <th scope="col" role="columnheader" className="mk4-cmp-col">
                  {AGENCY_COLUMN}
                </th>
                <th scope="col" role="columnheader" className="mk4-cmp-col mk4-cmp-col--balo">
                  {BALO_COLUMN}
                </th>
              </tr>
            </thead>
            <tbody role="rowgroup">
              {COMPARISON.rows.map((row) => (
                <tr key={row.label} role="row">
                  <th scope="row" role="rowheader" className="mk4-cmp-row">
                    {row.label}
                  </th>
                  <td role="cell" data-label={AGENCY_COLUMN} className="mk4-cmp-agency">
                    {row.agency}
                  </td>
                  <td role="cell" data-label={BALO_COLUMN} className="mk4-cmp-balo">
                    {row.balo}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </section>
  );
}
