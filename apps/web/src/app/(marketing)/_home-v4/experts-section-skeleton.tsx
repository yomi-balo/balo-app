const SKELETON_CARDS = ['first', 'second', 'third'] as const;

/**
 * BAL-715 — the Suspense fallback for the featured experts. Keeps the real section's `id`,
 * heading and grid so the anchor works and nothing shifts when the cards stream in; three flat
 * placeholder cards hold the height. They pulse only under `motion-safe`.
 */
export function ExpertsSectionSkeleton(): React.JSX.Element {
  return (
    <section id="experts" className="mk4-section" aria-busy="true">
      <div className="mk4-wrap mk4-stack">
        <div className="mk4-head">
          <h2 className="mk4-h2">Meet a few of the top 1%.</h2>
        </div>
        <div className="mk4-expert-grid" aria-hidden="true">
          {SKELETON_CARDS.map((key) => (
            <div key={key} className="mk4-expert-skel motion-safe:animate-pulse" />
          ))}
        </div>
      </div>
    </section>
  );
}
