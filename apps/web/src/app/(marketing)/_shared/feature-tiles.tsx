import type { LucideIcon } from 'lucide-react';

export interface FeatureTile {
  readonly icon: LucideIcon;
  readonly title: string;
  readonly body: string;
}

interface FeatureTilesProps {
  readonly items: readonly FeatureTile[];
}

/** BAL-716 — a four-up grid of icon tiles (flat cards). Server component. */
export function FeatureTiles({ items }: Readonly<FeatureTilesProps>): React.JSX.Element {
  return (
    <ul className="mk4-tile-grid" role="list">
      {items.map(({ icon: Icon, title, body }) => (
        <li key={title} className="mk4-value-card">
          <span className="mk4-icon-tile">
            <Icon size={22} aria-hidden="true" />
          </span>
          <h3 className="mk4-h3">{title}</h3>
          <p className="mk4-body">{body}</p>
        </li>
      ))}
    </ul>
  );
}
