/** BAL-693 — skeleton for the Requests page: a title, then the one action card. */
export default function AdminRequestsLoading(): React.JSX.Element {
  return (
    <output aria-busy="true" className="block">
      <span className="sr-only">Loading requests…</span>
      <div className="mb-6">
        <div className="bg-muted h-7 w-40 animate-pulse rounded" />
      </div>
      <div className="border-border bg-card max-w-xl space-y-3 rounded-2xl border p-6">
        <div className="bg-muted h-3 w-24 animate-pulse rounded" />
        <div className="bg-muted h-5 w-2/3 animate-pulse rounded" />
        <div className="bg-muted h-4 w-full animate-pulse rounded" />
        <div className="bg-muted h-9 w-32 animate-pulse rounded-md" />
      </div>
    </output>
  );
}
