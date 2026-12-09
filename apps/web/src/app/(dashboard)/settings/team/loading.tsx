import { SectionCard, SectionSkeleton } from '@/components/balo/section/section-states';

/**
 * Route-level loading skeleton for the company Team surface (BAL-347, BAL-684). Only the
 * Members card — the one section every member sees. Loading cannot know the viewer's
 * capability, so a manager's extra cards appear below it once loaded rather than a
 * non-manager's skeleton cards vanishing.
 */
export default function Loading(): React.JSX.Element {
  return (
    <div className="mx-auto max-w-3xl">
      <div className="bg-muted mb-6 h-9 w-56 animate-pulse rounded-lg" />
      <div className="flex flex-col gap-4">
        <SectionCard title="Members">
          <SectionSkeleton rows={4} />
        </SectionCard>
      </div>
    </div>
  );
}
