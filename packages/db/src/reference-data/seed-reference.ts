import {
  SALESFORCE_SUPPORT_TYPES,
  CERT_CATEGORIES,
  LANGUAGES,
  INDUSTRIES,
} from './expert-taxonomy';
import { eq } from 'drizzle-orm';
import type { Database } from '../client';
import * as schema from '../schema';
import { PRODUCT_CATEGORIES, SALESFORCE_PRODUCT_ALIASES } from './salesforce-taxonomy';
import {
  seedProductAliasesForVertical,
  seedProjectTagsForVertical,
  seedTaxonomyForVertical,
  slugify,
} from './taxonomy-seed';

/**
 * Reference data every environment needs (verticals, taxonomy, certifications, languages,
 * industries). Writes no users or experts: mock fixtures live in `seed-dev-fixtures.ts`.
 * `seedReference` takes the `db` to write through and opens no connection.
 */

/**
 * Project-type tags — 19 values across 4 groups (BAL-259). Vertical-scoped,
 * seeded for Salesforce. [groupName, groupSlug, tagNames[]].
 */
export const PROJECT_TAG_GROUPS: Array<[string, string, string[]]> = [
  [
    'Foundational',
    'foundational',
    [
      'New Salesforce Implementation',
      'Org Merge / Consolidation',
      'Data Migration / Data Cleanup',
      'Third-Party Tool Integration',
    ],
  ],
  [
    'Enhancement & expansion',
    'enhancement-expansion',
    [
      'Feature Enhancement / Customization',
      'Product / Cloud Expansion',
      'Mobile Experience Setup / Improvement',
      'AppExchange App / Custom App Build',
    ],
  ],
  [
    'Optimization',
    'optimization',
    [
      'System Cleanup / Optimization',
      'Salesforce Health Check / Audit',
      'Automation Setup',
      'Reporting / Dashboard Setup',
      'Security Review / Access Setup',
    ],
  ],
  [
    'Enablement & support',
    'enablement-support',
    [
      'Strategy / Best Practices Advisory',
      'User Onboarding / Training',
      'Managed Services / Ongoing Support',
      'Regulatory / Compliance Projects',
      'Recruitment / Interview Support',
      'Quality Assurance / Testing Support',
    ],
  ],
];

export { SALESFORCE_SUPPORT_TYPES, CERT_CATEGORIES, LANGUAGES, INDUSTRIES };

/** Salesforce (live) plus the inactive Microsoft and Adobe verticals. The mock `acme` vertical is a dev fixture. */
export const REFERENCE_VERTICALS = [
  {
    name: 'Salesforce',
    slug: 'salesforce',
    description: 'Salesforce ecosystem',
    isActive: true,
  },
  { name: 'Microsoft', slug: 'microsoft', description: 'Microsoft ecosystem', isActive: false },
  { name: 'Adobe', slug: 'adobe', description: 'Adobe ecosystem', isActive: false },
];

/**
 * Seed every reference table. Idempotent (`onConflictDoNothing` throughout) and writes no
 * `users` or `expert_*` rows.
 */
export async function seedReference(db: Database): Promise<void> {
  await db.insert(schema.verticals).values(REFERENCE_VERTICALS).onConflictDoNothing();

  const [salesforceVertical] = await db
    .select()
    .from(schema.verticals)
    .where(eq(schema.verticals.slug, 'salesforce'))
    .limit(1);
  if (!salesforceVertical) {
    throw new Error('Failed to fetch Salesforce vertical after insert');
  }
  const sfId = salesforceVertical.id;

  await seedTaxonomyForVertical(db, sfId, PRODUCT_CATEGORIES, SALESFORCE_SUPPORT_TYPES);
  await seedProductAliasesForVertical(db, sfId, SALESFORCE_PRODUCT_ALIASES);
  await seedProjectTagsForVertical(db, sfId, PROJECT_TAG_GROUPS);

  await db
    .insert(schema.certificationCategories)
    .values(CERT_CATEGORIES.map(([name, slug], i) => ({ name, slug, sortOrder: i })))
    .onConflictDoNothing();

  const certCats = await db.select().from(schema.certificationCategories);
  const certCatMap = Object.fromEntries(certCats.map((c) => [c.slug, c.id]));

  const certValues = CERT_CATEGORIES.flatMap(([, catSlug, entries]) =>
    entries.map((entry) => {
      const [name, slug] = Array.isArray(entry) ? entry : [entry, slugify(entry)];
      return { name, slug, verticalId: sfId, categoryId: certCatMap[catSlug] };
    })
  );
  await db.insert(schema.certifications).values(certValues).onConflictDoNothing();

  await db
    .insert(schema.languages)
    .values(
      LANGUAGES.map(([name, code, flagEmoji], i) => ({ name, code, flagEmoji, sortOrder: i }))
    )
    .onConflictDoNothing();

  await db
    .insert(schema.industries)
    .values(INDUSTRIES.map((name, i) => ({ name, slug: slugify(name), sortOrder: i })))
    .onConflictDoNothing();
}
