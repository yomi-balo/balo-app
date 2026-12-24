import { describe, expect, it } from 'vitest';
import { MIGRATION_PROJECT_TAG_SLUGS } from '@balo/shared/project-requests';
import { PROJECT_TAG_GROUPS } from '../reference-data/seed-reference';
import { slugify } from '../reference-data/taxonomy-seed';

/**
 * "Records to move" is offered for the briefs tagged with a migration slug. Those slugs are
 * restated in `@balo/shared` (which cannot import `@balo/db`), so a renamed seed tag would
 * silently stop the question being offered. This pins each slug to a seeded project tag name.
 */
describe('migration tag slugs are seeded', () => {
  const seededSlugs = PROJECT_TAG_GROUPS.flatMap(([, , names]) =>
    names.map((name) => slugify(name))
  );

  it.each(MIGRATION_PROJECT_TAG_SLUGS)('%s is the slug of a seeded project tag', (slug) => {
    expect(seededSlugs).toContain(slug);
  });
});
