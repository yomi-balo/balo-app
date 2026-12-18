import { Check } from 'lucide-react';

interface HeroTicksProps {
  readonly items: readonly string[];
}

/** BAL-716 — the hero's tick row (same markup as the v4 home hero). Server component. */
export function HeroTicks({ items }: Readonly<HeroTicksProps>): React.JSX.Element {
  return (
    <ul className="mk4-ticks" role="list">
      {items.map((item) => (
        <li key={item}>
          <Check size={16} strokeWidth={2.5} aria-hidden="true" />
          {item}
        </li>
      ))}
    </ul>
  );
}
