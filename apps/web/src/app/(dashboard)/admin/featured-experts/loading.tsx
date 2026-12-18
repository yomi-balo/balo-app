/** Skeleton matching the staff featuring page: heading, note, and a list card. */
export default function AdminFeaturedExpertsLoading(): React.JSX.Element {
  return (
    <output aria-busy="true" className="mx-auto block max-w-3xl">
      <span className="sr-only">Loading the home page experts…</span>
      <div className="bg-muted mb-2 h-6 w-48 animate-pulse rounded" />
      <div className="bg-muted mb-6 h-4 w-80 animate-pulse rounded" />
      <div className="border-border bg-card rounded-2xl border p-5">
        {['first', 'second', 'third', 'fourth'].map((row) => (
          <div key={row} className="flex items-center gap-4 py-3.5">
            <div className="flex-1 space-y-2">
              <div className="bg-muted h-4 w-40 animate-pulse rounded" />
              <div className="bg-muted h-3 w-64 animate-pulse rounded" />
            </div>
            <div className="bg-muted h-6 w-11 animate-pulse rounded-full" />
          </div>
        ))}
      </div>
    </output>
  );
}
