/**
 * BAL-716 — the loading shell for the marketing content pages: a hero-shaped `animate-pulse`
 * block, no gradient. Each page segment's `loading.tsx` renders it, so navigating to one of them
 * never flashes the home's skeleton (the group-level `loading.tsx`). Tailwind only: the page
 * stylesheets are not loaded until the page itself renders.
 */
export function MarketingPageSkeleton(): React.JSX.Element {
  return (
    <div
      className="bg-background mx-auto min-h-[60vh] w-full max-w-[1200px] animate-pulse px-6 py-16"
      role="status"
      aria-busy="true"
    >
      <span className="sr-only">Loading page…</span>
      <div className="bg-muted h-6 w-40 rounded-full" />
      <div className="bg-muted mt-6 h-12 w-3/4 max-w-xl rounded-lg" />
      <div className="bg-muted mt-4 h-5 w-2/3 max-w-lg rounded-lg" />
      <div className="bg-muted mt-8 h-11 w-44 rounded-lg" />
    </div>
  );
}
