import { eq } from 'drizzle-orm';
import { mapWithConcurrency } from '@balo/shared/async';
import type { Database } from '../client';
import { isLocalDatabaseUrl } from '../migration-database-url';
import * as schema from '../schema';
import { seedTaxonomyForVertical } from './taxonomy-seed';

/**
 * Local-only mock data: the `acme` mock vertical (proving the taxonomy seeder hardcodes nothing)
 * and three approved, searchable `seed_acme_*` experts. Never run against a shared or production
 * database — `assertDevFixturesAllowed` refuses unless the invoker opts in. `seedDevFixtures`
 * takes the `db` to write through and opens no connection.
 */

export const DEV_FIXTURES_OPT_IN_ENV_VAR = 'ALLOW_DEV_FIXTURES';

export const ACME_VERTICAL = {
  name: 'Acme Cloud',
  slug: 'acme',
  description: 'Mock vertical for the taxonomy data-driven path',
  isActive: true,
};

/**
 * Second-vertical taxonomy — intentionally a DIFFERENT shape than Salesforce.
 * Proves the seeder hardcodes nothing: the same `seedTaxonomyForVertical` loop
 * drives both verticals. [categoryName, categorySlug, productNames[]]
 */
export const ACME_CATEGORIES: Array<[string, string, string[]]> = [
  ['Core Platform', 'core-platform', ['Acme Core', 'Acme Flows']],
  ['Analytics', 'analytics', ['Acme Insights', 'Acme Reports']],
];

/** Acme's per-vertical support types. [name, slug][] */
export const ACME_SUPPORT_TYPES: Array<[string, string]> = [
  ['Implementation', 'implementation'],
  ['Optimisation', 'optimisation'],
  ['Audit', 'audit'],
];

/**
 * Mock approved + searchable experts for the `acme` vertical. Idempotent by a
 * stable workosId / email marker. Each picks a product slug + support-type slug
 * from acme's own taxonomy so search facets surface real acme data.
 * [workosId, email, firstName, lastName, headline, productSlug, supportTypeSlug]
 */
export const ACME_EXPERTS: Array<[string, string, string, string, string, string, string]> = [
  [
    'seed_acme_0',
    'acme-expert-0@seed.balo.dev',
    'Aria',
    'Stone',
    'Acme Core implementation lead',
    'acme-core',
    'implementation',
  ],
  [
    'seed_acme_1',
    'acme-expert-1@seed.balo.dev',
    'Bruno',
    'Vega',
    'Acme analytics & reporting specialist',
    'acme-insights',
    'optimisation',
  ],
  [
    'seed_acme_2',
    'acme-expert-2@seed.balo.dev',
    'Cora',
    'Lin',
    'Acme Flows architecture & audit',
    'acme-flows',
    'audit',
  ],
];

type SeedEnv = Readonly<Record<string, string | undefined>>;

/**
 * Throws unless dev fixtures may be written. Checks run in order: production (wins over the
 * opt-in), the opt-in (set by the invoker, never a package script, exactly `true`), then the
 * target (`DATABASE_URL` must be present and local, even with the opt-in). It checks the env, not
 * the `db` handle, so a caller must pass the env its connection was opened from. Messages never
 * echo the URL: it carries the password.
 */
export function assertDevFixturesAllowed(env: SeedEnv): void {
  if (env.NODE_ENV?.trim().toLowerCase() === 'production') {
    throw new Error(
      'Refusing to seed dev fixtures: NODE_ENV is production. Dev fixtures are local-only.'
    );
  }
  if (env[DEV_FIXTURES_OPT_IN_ENV_VAR] !== 'true') {
    throw new Error(
      `Refusing to seed dev fixtures: set ${DEV_FIXTURES_OPT_IN_ENV_VAR}=true to opt in. Dev fixtures are local-only.`
    );
  }
  const databaseUrl = env.DATABASE_URL?.trim();
  if (!databaseUrl || !isLocalDatabaseUrl(databaseUrl)) {
    throw new Error(
      'Refusing to seed dev fixtures: DATABASE_URL is missing, is not a local database (localhost or 127.0.0.1), or is not a valid connection URL. Dev fixtures are local-only.'
    );
  }
}

/**
 * Seed a handful of approved + searchable experts in the `acme` vertical so
 * local dev mirrors the data-only path (a second vertical reachable via
 * `?vertical=acme`). Idempotent: keyed on stable workosId / email markers and
 * skipped entirely if already present. Each competency draws from acme's own
 * products + support types.
 */
async function seedAcmeExperts(db: Database, acmeVerticalId: string): Promise<void> {
  // Resolve acme products + support types by slug (seeded above).
  const products = await db
    .select()
    .from(schema.products)
    .where(eq(schema.products.verticalId, acmeVerticalId));
  const productBySlug = Object.fromEntries(products.map((p) => [p.slug, p.id]));

  const supportTypes = await db
    .select()
    .from(schema.supportTypes)
    .where(eq(schema.supportTypes.verticalId, acmeVerticalId));
  const supportTypeBySlug = Object.fromEntries(supportTypes.map((s) => [s.slug, s.id]));

  // Concurrency 1 is deliberate: each expert's transaction is a savepoint on one connection, so
  // they must not overlap.
  await mapWithConcurrency(
    ACME_EXPERTS,
    1,
    async ([workosId, email, firstName, lastName, headline, productSlug, supportTypeSlug]) => {
      // Idempotency: skip if this seed user already exists.
      const [existingUser] = await db
        .select()
        .from(schema.users)
        .where(eq(schema.users.workosId, workosId))
        .limit(1);
      if (existingUser) return;

      // Each expert's user + profile + competency inserts are atomic, so a
      // mid-insert crash rolls back cleanly and never leaves a profile-less
      // seed user for the next run to skip.
      await db.transaction(async (tx) => {
        const [user] = await tx
          .insert(schema.users)
          .values({
            workosId,
            email,
            emailVerified: true,
            firstName,
            lastName,
            activeMode: 'expert',
            onboardingCompleted: true,
          })
          .onConflictDoNothing()
          .returning();
        if (!user) return;

        const now = new Date();
        const [profile] = await tx
          .insert(schema.expertProfiles)
          .values({
            userId: user.id,
            verticalId: acmeVerticalId,
            type: 'freelancer',
            headline,
            bio: 'Seeded mock-vertical expert for the taxonomy data-only path.',
            rateCents: 200,
            searchable: true,
            // Set directly, without a calendar, so local dev experts show Book a call.
            bookable: true,
            applicationStatus: 'approved',
            submittedAt: now,
            approvedAt: now,
            skillsLocked: true,
          })
          .returning();
        if (!profile) return;

        const productId = productBySlug[productSlug];
        const supportTypeId = supportTypeBySlug[supportTypeSlug];
        if (productId && supportTypeId) {
          await tx
            .insert(schema.expertCompetency)
            .values({
              expertProfileId: profile.id,
              productId,
              supportTypeId,
              proficiency: 8,
              selfProficiency: 8,
            })
            .onConflictDoNothing();
        }
      });
    }
  );
}

/**
 * Seed the mock `acme` vertical, its taxonomy and its three mock experts. The guard is the first
 * statement, so a refusal runs no query. Depends on no reference rows.
 */
export async function seedDevFixtures(db: Database, env: SeedEnv): Promise<void> {
  assertDevFixturesAllowed(env);

  await db.insert(schema.verticals).values(ACME_VERTICAL).onConflictDoNothing();

  const [acmeVertical] = await db
    .select()
    .from(schema.verticals)
    .where(eq(schema.verticals.slug, 'acme'))
    .limit(1);
  if (!acmeVertical) {
    throw new Error('Failed to fetch Acme vertical after insert');
  }
  const acmeId = acmeVertical.id;

  await seedTaxonomyForVertical(db, acmeId, ACME_CATEGORIES, ACME_SUPPORT_TYPES);
  await seedAcmeExperts(db, acmeId);
}
