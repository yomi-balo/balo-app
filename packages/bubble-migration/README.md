# @balo/bubble-migration

Tooling for the Bubble → Balo data migration. Today it can snapshot Bubble's schema, check it for
drift, and extract every migrating record into a raw landing schema. It never writes product tables.

## Commands

```bash
pnpm --filter @balo/bubble-migration snapshot      # refresh schema/bubble-meta.snapshot.json
pnpm --filter @balo/bubble-migration check-drift   # compare live /meta with the snapshot
pnpm --filter @balo/bubble-migration extract [-- --run=<uuid>]
pnpm --filter @balo/bubble-migration stripe-balance-report [-- --join-landing=<uuid>]
pnpm --filter @balo/bubble-migration text-census -- --run=<uuid>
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

## Stripe balance report

`stripe-balance-report` pages every Stripe customer and every open invoice and reports the credit
balances held. It is read-only by construction: the only Stripe call is a fixed `GET` to
`/v1/customers` and `/v1/invoices`, and `STRIPE_MIGRATION_READ_KEY` must be a restricted key
(`rk_live_` or `rk_test_`); a secret `sk_` key is refused. An `rk_` key can still be granted write access, so create it with Customers: Read and Invoices: Read only and revoke it after the run; read-only is enforced by the code (fixed `GET`, two allowed paths, fixed host, no redirects). Set the key in your shell for the run and
never commit it. The summary states the mode (live or test) taken from the key prefix.

Two sources are read per customer, both normalised to Stripe's `balance` sign (negative is credit,
positive is owed):

- `balance`, in the customer's default currency.
- `invoice_credit_balance`, a map of currency to amount that Stripe signs the opposite way (positive
  is credit), so each entry is negated. The default currency is never emitted twice; when the map
  disagrees with `balance` the customer is listed in `balance-mismatches.csv` (counted in `balance mismatches`) and `balance` is used.
  Other currencies in the map become their own rows.

Only ids, currencies and integer amounts are read. Names, emails, descriptions, addresses and
metadata never enter the report.

Files go to `packages/bubble-migration/out/stripe-balance-<timestamp>/` (gitignored):
`customer-balances.csv` (`customer_id,currency,balance_minor,kind,source`), `open-invoices.csv`,
`balance-mismatches.csv` (always written, header-only when empty; raw and normalised credit-map
figures beside `balance`) and `summary.txt`: four files, seven with the join. The console prints only
the per-currency summary and the output directory.

The output directory holds live per-customer balances. After the summary is reviewed, delete the
run's `out/stripe-balance-*` directory: ADR-1061 allows that data only in production and the landing
project.

With `--join-landing=<run-uuid>`, customers are matched to the landed `👥profile:clientcompany` rows
of that run (the run's `👥profile:clientcompany` entry must be `complete`) by `🤑 Stripe: Customer ID`. This needs
`MIGRATION_LANDING_DATABASE_URL`, reads nothing but that one caption, and writes no DDL. It adds
`balances-without-company.csv` (one row per customer and currency; the summary counts customers
and rows), `companies-without-customer.csv` (`no_customer_id` or `not_in_stripe`) and
`duplicate-customer-refs.csv` (one row per company sharing a customer id); the summary counts the
distinct shared ids as `duplicate_customer_refs`.

## Text census

`text-census --run=<uuid>` reads the landed text fields of one extract run and reports, per mapped
field, row and BBCode counts, warning counts by code, default and locked terms skipped, and max and
p95 text length. It prints counts only (no values, ids or emails) and exits 1 after printing when a
mapped type is not `complete` for the run. It never writes to the database or to files.

> **Run it against `balo-migration` landing data only, never balo-dev, staging or production.** It
> uses `MIGRATION_LANDING_DATABASE_URL` and applies the same landing-database guards as `extract`.

## Tests

```bash
pnpm --filter @balo/bubble-migration test   # unit tests
pnpm test:integration                       # includes landing-store.integration.test.ts (Docker)
```
