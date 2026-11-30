# @balo/bubble-migration

Tooling for the Bubble → Balo data migration. Today it can snapshot Bubble's schema, check it for
drift, and extract every migrating record into a raw landing schema. It never writes product tables.

## Commands

```bash
pnpm --filter @balo/bubble-migration snapshot      # refresh schema/bubble-meta.snapshot.json
pnpm --filter @balo/bubble-migration check-drift   # compare live /meta with the snapshot
pnpm --filter @balo/bubble-migration extract [-- --run=<uuid>]
```

## Extract

`extract` checks drift first and stops (exit 1) if Bubble's schema no longer matches the snapshot.
It then pages each type in `EXTRACT_TYPES` out of the Bubble Data API in `Created Date` windows (two
requests in flight at most, with retry and backoff), drops the redacted token fields (matched by field id, inventory caption and the caption recorded in the snapshot), and upserts
the rows into `bubble_raw.records`.

> **Never point `MIGRATION_LANDING_DATABASE_URL` at balo-dev, staging or production.** Use a
> dedicated landing database. The command refuses a URL that resolves to the same host, database and
> user, or the same Supabase project, as `DATABASE_URL`. After connecting it also refuses any database
> that has `public.users` or `drizzle.__drizzle_migrations`, so it still stops when `DATABASE_URL` is
> unset. It cannot know about every environment.

`extract` also refuses to run when live Bubble meta does not report `use_captions_for_get: true`, or
when a field has been added to an extracted type since the snapshot: re-run `snapshot` and review
redaction first.

| Variable                         | Purpose                                                                               |
| -------------------------------- | ------------------------------------------------------------------------------------- |
| `BUBBLE_API_TOKEN`               | Bearer token for the Bubble Data API (required)                                       |
| `MIGRATION_LANDING_DATABASE_URL` | Postgres URL of the landing database; schema `bubble_raw` is created there (required) |
| `DATABASE_URL`                   | Optional; refuses a landing URL that matches it (the connected check runs regardless) |

### Landing schema

`schema/bubble-raw.sql` is applied idempotently on every run. It is outside the Drizzle migrations.

- `bubble_raw.runs`: one row per run (`id`, `started_at`, `finished_at`, `status`, `snapshot_hash`)
  and the manifest in `type_counts`.
- `bubble_raw.records`: `(run_id, bubble_type, bubble_id)` is the key; `payload` is the Bubble row
  as returned, minus redacted captions.

### Manifest

`runs.type_counts` is keyed by the Bubble type key, verbatim:

```json
{
  "user": { "status": "complete", "apiTotal": 1200, "landed": 1200 },
  "📞consultationlog": { "status": "not_exposed" },
  "📂case": { "status": "failed", "apiTotal": 10, "landed": 9 },
  "💬message": { "status": "pending" }
}
```

`status` is `complete`, `not_exposed` (live `/meta` `get` does not list the type; it is never requested),
`failed` or `pending`. Exposure comes from live `/meta`, never from an HTTP status: a type live
`/meta` lists that answers 401, 403 or 404 is `failed`, so a bad token or a blocked route cannot
look like a finished run. A type is also `failed` when a request keeps failing, a payload holds a
NUL character, or the landed row count differs from the total the API reported. The run is
`complete` only when no type failed.

### Resume

Run one `extract` invocation per run id at a time. Two concurrent invocations of the same `--run` can delete each other's rows.

Re-run with the same id: `extract -- --run=<uuid>`. Types already `complete` are skipped, the run
keeps its original start time (so rows created since are excluded), and the stored hash must still
match. `runs.snapshot_hash` covers the snapshot file and the inventory (`EXTRACT_TYPES` and
`NEVER_EXTRACT_TYPES`, redacted fields included), so changing either refuses the resume. A type that
is not `complete` has its rows for that run deleted before it is extracted again. If the snapshot or inventory changed, or a type fails because rows were deleted in Bubble, start a new run
by omitting `--run`; the command prints the id it generated.

### Scope

Nothing is published, enqueued or sent, and no analytics are tracked (an invariant test enforces
this). Output is limited to type names, counts and run ids; payloads, tokens and response bodies are
never printed.

The live extraction run is not part of the PR that introduced this command.

## Tests

```bash
pnpm --filter @balo/bubble-migration test   # unit tests
pnpm test:integration                       # includes landing-store.integration.test.ts (Docker)
```
