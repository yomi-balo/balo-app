import { drizzle } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';
import * as schema from './schema';
import { assertDevFixturesAllowed, seedDevFixtures } from './reference-data/seed-dev-fixtures';
import { seedReference } from './reference-data/seed-reference';

const DEV_FIXTURES_FLAG = '--dev-fixtures';

type SeedMode = 'reference' | 'dev';

/** Validates argv without touching the database, so bad input fails before any connection. */
function parseMode(argv: readonly string[]): SeedMode {
  // pnpm forwards a literal `--` before script arguments; it carries no meaning here.
  const args = argv.filter((arg) => arg !== '--');
  if (args.length === 0) return 'reference';
  if (args.length === 1 && args[0] === DEV_FIXTURES_FLAG) return 'dev';
  throw new Error(`usage: seed.ts [${DEV_FIXTURES_FLAG}]`);
}

async function run(mode: SeedMode): Promise<void> {
  // Refuse before reading DATABASE_URL or connecting, so a refusal writes nothing at all.
  if (mode === 'dev') {
    assertDevFixturesAllowed(process.env);
  }

  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    throw new Error('DATABASE_URL environment variable is required');
  }
  // `prepare: false`: a named COMMIT silently rolls back otherwise (see packages/db/src/client.ts).
  const client = postgres(connectionString, { max: 1, prepare: false });
  const db = drizzle(client, { schema });
  try {
    console.log(
      mode === 'dev' ? 'Seeding reference data + dev fixtures...' : 'Seeding reference data...'
    );
    await seedReference(db);
    if (mode === 'dev') {
      await seedDevFixtures(db, process.env);
    }

    const counts = await Promise.all([
      db.select().from(schema.verticals),
      db.select().from(schema.supportTypes),
      db.select().from(schema.categories),
      db.select().from(schema.products),
      db.select().from(schema.certificationCategories),
      db.select().from(schema.certifications),
      db.select().from(schema.languages),
      db.select().from(schema.industries),
      db.select().from(schema.projectTagGroups),
      db.select().from(schema.projectTags),
    ]);

    console.log(
      `\n[${mode}] Seed complete. Seeded ${counts[0].length} verticals, ${counts[1].length} support types, ${counts[2].length} categories, ${counts[3].length} products, ${counts[4].length} certification categories, ${counts[5].length} certifications, ${counts[6].length} languages, ${counts[7].length} industries, ${counts[8].length} project tag groups, ${counts[9].length} project tags.`
    );
  } finally {
    await client.end();
  }
}

try {
  await run(parseMode(process.argv.slice(2)));
} catch (error: unknown) {
  console.error('Seed failed:', error instanceof Error ? error.message : String(error));
  process.exit(1);
}
