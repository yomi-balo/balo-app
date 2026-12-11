/** BAL-693 — skeleton for the client setup form: crumb, then a card of fields. */
export default function AdminNewRequestLoading(): React.JSX.Element {
  return (
    <output aria-busy="true" className="mx-auto block w-full max-w-2xl">
      <span className="sr-only">Loading the setup form…</span>
      <div className="bg-muted mb-4 h-4 w-56 animate-pulse rounded" />
      <div className="border-border bg-card space-y-5 rounded-2xl border p-6">
        <div className="space-y-2">
          <div className="bg-muted h-7 w-3/4 animate-pulse rounded" />
          <div className="bg-muted h-4 w-full animate-pulse rounded" />
        </div>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          {['field-a', 'field-b', 'field-c', 'field-d'].map((key) => (
            <div key={key} className="bg-muted h-9 animate-pulse rounded-md" />
          ))}
        </div>
        <div className="bg-muted h-9 animate-pulse rounded-md" />
      </div>
    </output>
  );
}
