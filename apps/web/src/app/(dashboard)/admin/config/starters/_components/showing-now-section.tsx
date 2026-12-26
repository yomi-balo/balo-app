import { requestsLabel, SHOWING_NOW_TITLE } from '../_lib/starter-copy';
import type { ShownStarterDto } from '../_lib/starters-admin-types';

/** The up-to-four options clients see today: the answer to pins, dates and order combined. */
export function ShowingNowSection({
  shown,
}: Readonly<{ shown: readonly ShownStarterDto[] }>): React.JSX.Element {
  return (
    <section className="flex flex-col gap-4" aria-labelledby="starters-showing-now">
      <h2 id="starters-showing-now" className="text-foreground text-lg font-semibold">
        {SHOWING_NOW_TITLE}
      </h2>
      <ul className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {shown.map((starter) => (
          <li key={starter.id} className="flex flex-col gap-2">
            <div className="border-border flex min-h-12 items-center rounded-[10px] border px-4 py-3 text-sm font-medium">
              {starter.label}
            </div>
            <span className="text-muted-foreground text-sm">
              {starter.pinnedUntilLabel ?? `${requestsLabel(starter.last90Days)} in 90 days`}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}
