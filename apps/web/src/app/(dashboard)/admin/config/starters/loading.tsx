/** Skeleton matching the Starter suggestions page: back link, header, then the four sections. */
export default function AdminStartersLoading(): React.JSX.Element {
  return (
    <output aria-busy="true" className="mx-auto block max-w-[1088px]">
      <span className="sr-only">Loading starter suggestions…</span>
      <div className="bg-muted mb-4 h-4 w-32 animate-pulse rounded" />
      <div className="mb-10 flex items-center gap-3.5">
        <div className="bg-muted size-11 animate-pulse rounded-xl" />
        <div className="space-y-2">
          <div className="bg-muted h-6 w-48 animate-pulse rounded" />
          <div className="bg-muted h-4 w-72 animate-pulse rounded" />
        </div>
      </div>
      <div className="flex flex-col gap-4">
        {['block-showing', 'block-suggestions', 'block-live'].map((key) => (
          <div key={key} className="border-border bg-card rounded-2xl border p-5">
            <div className="bg-muted mb-3 h-4 w-32 animate-pulse rounded" />
            <div className="bg-muted h-10 w-full animate-pulse rounded" />
          </div>
        ))}
      </div>
    </output>
  );
}
