import { describe, it, expect } from 'vitest';
import { and, count, eq } from 'drizzle-orm';
import { db } from '../client';
import {
  certificationCategories,
  certifications,
  categories,
  expertCompetency,
  expertProfiles,
  industries,
  languages,
  productAliases,
  products,
  projectTagGroups,
  projectTags,
  supportTypes,
  users,
  verticals,
} from '../schema';
import {
  ACME_CATEGORIES,
  ACME_EXPERTS,
  ACME_SUPPORT_TYPES,
  seedDevFixtures,
} from './seed-dev-fixtures';
import {
  CERT_CATEGORIES,
  INDUSTRIES,
  LANGUAGES,
  PROJECT_TAG_GROUPS,
  SALESFORCE_SUPPORT_TYPES,
  seedReference,
} from './seed-reference';

/**
 * BAL-673 — `db:seed` is reference-only; Acme mock data is an explicit dev opt-in. The integration
 * database is migrated and holds only the `salesforce` vertical (global-setup), so these tests
 * assert the ABSENCE of acme / users / expert profiles and compare row-count snapshots, never an
 * empty database.
 */

const DEV_ENV = {
  ALLOW_DEV_FIXTURES: 'true',
  DATABASE_URL: 'postgresql://postgres:postgres@localhost:5432/balo_test',
};

const SNAPSHOT_TABLES = {
  verticals,
  categories,
  products,
  support_types: supportTypes,
  product_aliases: productAliases,
  project_tag_groups: projectTagGroups,
  project_tags: projectTags,
  certification_categories: certificationCategories,
  certifications,
  languages,
  industries,
  users,
  expert_profiles: expertProfiles,
  expert_competency: expertCompetency,
};

type Snapshot = Record<keyof typeof SNAPSHOT_TABLES, number>;

async function snapshot(): Promise<Snapshot> {
  const entries = await Promise.all(
    Object.entries(SNAPSHOT_TABLES).map(async ([name, table]) => {
      const [row] = await db.select({ value: count() }).from(table);
      return [name, row?.value ?? 0] as const;
    })
  );
  return Object.fromEntries(entries) as Snapshot;
}

function diff(after: Snapshot, before: Snapshot): Snapshot {
  return Object.fromEntries(
    Object.keys(SNAPSHOT_TABLES).map((name) => {
      const key = name as keyof Snapshot;
      return [key, after[key] - before[key]];
    })
  ) as Snapshot;
}

async function countRows(table: (typeof SNAPSHOT_TABLES)[keyof typeof SNAPSHOT_TABLES]) {
  const [row] = await db.select({ value: count() }).from(table);
  return row?.value ?? 0;
}

describe('seedReference', () => {
  it('writes no acme vertical, users or expert profiles', async () => {
    const acmeBefore = await db.select().from(verticals).where(eq(verticals.slug, 'acme'));
    const before = await snapshot();

    await seedReference(db);

    const acmeAfter = await db.select().from(verticals).where(eq(verticals.slug, 'acme'));
    const delta = diff(await snapshot(), before);
    expect(acmeAfter).toHaveLength(acmeBefore.length);
    expect(delta.users).toBe(0);
    expect(delta.expert_profiles).toBe(0);
    expect(delta.expert_competency).toBe(0);
  });

  it('keeps salesforce active and microsoft/adobe inactive', async () => {
    await seedReference(db);

    const rows = await db.select().from(verticals);
    const activeBySlug = Object.fromEntries(rows.map((v) => [v.slug, v.isActive]));
    expect(activeBySlug.salesforce).toBe(true);
    expect(activeBySlug.microsoft).toBe(false);
    expect(activeBySlug.adobe).toBe(false);
  });

  it('seeds the reference content from the exported constants', async () => {
    await seedReference(db);

    const certEntryCount = CERT_CATEGORIES.reduce((sum, [, , entries]) => sum + entries.length, 0);
    const tagCount = PROJECT_TAG_GROUPS.reduce((sum, [, , names]) => sum + names.length, 0);

    expect(await countRows(languages)).toBe(LANGUAGES.length);
    expect(await countRows(industries)).toBe(INDUSTRIES.length);
    expect(await countRows(certificationCategories)).toBe(CERT_CATEGORIES.length);
    expect(await countRows(certifications)).toBe(certEntryCount);
    expect(await countRows(projectTagGroups)).toBe(PROJECT_TAG_GROUPS.length);
    expect(await countRows(projectTags)).toBe(tagCount);
    expect(await countRows(supportTypes)).toBe(SALESFORCE_SUPPORT_TYPES.length);
  });

  it('changes nothing when run twice', async () => {
    await seedReference(db);
    const first = await snapshot();

    await seedReference(db);

    expect(await snapshot()).toEqual(first);
  });
});

describe('seedDevFixtures', () => {
  it('adds exactly the acme fixtures on top of the reference data', async () => {
    await seedReference(db);
    const reference = await snapshot();

    await seedDevFixtures(db, DEV_ENV);
    const delta = diff(await snapshot(), reference);

    const acmeProductCount = ACME_CATEGORIES.reduce((sum, [, , names]) => sum + names.length, 0);
    expect(delta).toEqual({
      verticals: 1,
      categories: ACME_CATEGORIES.length,
      products: acmeProductCount,
      support_types: ACME_SUPPORT_TYPES.length,
      product_aliases: 0,
      project_tag_groups: 0,
      project_tags: 0,
      certification_categories: 0,
      certifications: 0,
      languages: 0,
      industries: 0,
      users: ACME_EXPERTS.length,
      expert_profiles: ACME_EXPERTS.length,
      expert_competency: ACME_EXPERTS.length,
    });
  });

  it('gives every seed_acme user an approved, searchable acme profile with one competency', async () => {
    await seedReference(db);
    await seedDevFixtures(db, DEV_ENV);

    const [acme] = await db.select().from(verticals).where(eq(verticals.slug, 'acme'));
    expect(acme).toBeDefined();

    for (const [workosId] of ACME_EXPERTS) {
      const [user] = await db.select().from(users).where(eq(users.workosId, workosId));
      expect(user).toBeDefined();
      const profiles = await db
        .select()
        .from(expertProfiles)
        .where(
          and(
            eq(expertProfiles.userId, user?.id ?? ''),
            eq(expertProfiles.verticalId, acme?.id ?? ''),
            eq(expertProfiles.applicationStatus, 'approved'),
            eq(expertProfiles.searchable, true)
          )
        );
      expect(profiles).toHaveLength(1);
      const competencies = await db
        .select()
        .from(expertCompetency)
        .where(eq(expertCompetency.expertProfileId, profiles[0]?.id ?? ''));
      expect(competencies).toHaveLength(1);
    }
  });

  it('changes nothing when reference + dev fixtures run twice', async () => {
    await seedReference(db);
    await seedDevFixtures(db, DEV_ENV);
    const first = await snapshot();

    await seedReference(db);
    await seedDevFixtures(db, DEV_ENV);

    expect(await snapshot()).toEqual(first);
  });

  it('refuses without the opt-in and writes nothing', async () => {
    const before = await snapshot();

    await expect(seedDevFixtures(db, {})).rejects.toThrow(/ALLOW_DEV_FIXTURES/);

    expect(await snapshot()).toEqual(before);
  });
});
