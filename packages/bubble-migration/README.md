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
pnpm --filter @balo/bubble-migration load-accounts -- --run=<uuid> [--apply --target-ref=<ref> --workos-env=live|test]
pnpm --filter @balo/bubble-migration load-opening-balances -- --run=<uuid> [--apply --target-ref=<ref> --confirm-total=<minor units>]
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

## Load accounts

`load-accounts --run=<uuid>` turns one complete landing run (`user` and `👥profile:clientcompany`
both `complete`) into users, companies, memberships and domain claims. Unlike the other commands it
can write to the product database, and only with `--apply`.

**Dry run (the default).** Plans from landing data alone and writes the report. It does not import
`@balo/db`, does not need `DATABASE_URL` or `WORKOS_API_KEY`, and never touches the target. Run it
first: an option value the plan cannot map (a status, role or currency) fails the run here, before
anything is written.

**Apply.** `--apply --target-ref=<supabase project ref> --workos-env=live|test` are required
together. Before anything is read or opened it refuses unless `DATABASE_URL` names exactly one
Supabase host (a direct `db.<ref>.supabase.co` or a `*.pooler.supabase.com` pooler) whose project is
`--target-ref`, with the host's and the user's ref agreeing; localhost, any other host, a host list
and a `host=` query parameter are refused, and so is balo-dev. It also needs `WORKOS_API_KEY`, which
must start with `sk_live_` for `--workos-env=live` and `sk_test_` for `--workos-env=test`, so a
production load cannot run on a staging key. Then, as a second check, it confirms the key can see a
user the target already has (a non-empty target only). Users go in one at a time (WorkOS first,
throttled; 429s, 5xx and network errors are retried, other 4xx are not), then companies with their
members and domain claims. A failed item is recorded and the run carries on; the exit code is 1 when
any user or company failed.

Keep `LOG_LEVEL` at `info` (the `load-accounts` script sets it). At `debug` the database client
logs every query's SQL text to the console; the default outside production is `debug`.

- **Idempotent.** A user is keyed by `users.legacy_bubble_id`, a company (and each extra personal
  workspace) by `bubble_migration.id_map`, which the loader creates on the target. A re-run over
  unchanged data writes nothing and leaves every `updated_at` alone. A changed email, name or
  verified flag in Bubble is pushed to WorkOS and the row.
- **Heals.** Every WorkOS user the loader creates is tagged with the Bubble user id in its
  `metadata.bubbleId`. A WorkOS user found by email whose Balo row is missing is reused only when
  that tag equals this Bubble user's id (a crashed earlier run); its `externalId` becomes the Balo
  id and its name and verified flag are brought level with Bubble. Any other WorkOS user with that
  email (an abandoned sign-up, an account made on the platform) is never reused or changed: no row
  is written and the Bubble id is listed as `workos_user_not_ours`.
- **Domain claims.** An organisation claims its `Company Domain` only when its owner's email is
  verified and sits on that domain (the 2.0 sign-up rule). Otherwise it still loads, with no claim,
  and is listed as `domain_unproven`.
- **Never deletes or revives.** A user soft-deleted in the target is skipped and reported, as is a
  member whose membership was soft-removed (`membership_removed_in_target`) and a domain the
  company claimed and released (`org_domain_released_in_target`).
- **Owner changes.** The loader never deletes, so re-running after a Bubble owner change leaves the
  old owner's membership in place next to the new one. Rehearse into a fresh target.
- **Bubble wins on re-run.** A re-run writes the Bubble value over every field the loader owns:
  names, email, verified flag, and a live membership's role and join method. Run it before go-live
  only; after go-live it would undo changes people made in 2.0, such as a demotion.
- **Sends nothing.** No invitation, verification, magic-auth or password-reset email, no password
  set, no notification and no analytics event. Invariant tests enforce it.

**Test accounts.** Emails on `revido.io` and `revido.co` are always excluded. Put further exact
emails in `packages/bubble-migration/excluded-emails.txt` (gitignored; one per line, `#` comments).

**Report.** `out/load-accounts-<timestamp>/exceptions.csv` holds `kind,bubble_type,bubble_id` and
nothing else. The console prints counts only. Run the dry run and review the exceptions before the
first apply.

| Variable                         | Purpose                                                                                                  |
| -------------------------------- | -------------------------------------------------------------------------------------------------------- |
| `MIGRATION_LANDING_DATABASE_URL` | The landing database to read (required)                                                                  |
| `DATABASE_URL`                   | The target database; checked against `--target-ref` on apply                                             |
| `WORKOS_API_KEY`                 | WorkOS API key of the target's environment (apply only); `sk_live_`/`sk_test_` must match `--workos-env` |

## Load opening balances

`load-opening-balances --run=<uuid>` turns each loaded company's Stripe credit into one opening
`adjustment` entry on its credit wallet. It reads Stripe with the same read-only key as
`stripe-balance-report`, pairs each customer with the landed companies whose
`🤑 Stripe: Customer ID` names it, and reads `bubble_migration.id_map` on the target to know which
companies landed. It needs `DATABASE_URL`, `MIGRATION_LANDING_DATABASE_URL` and
`STRIPE_MIGRATION_READ_KEY`; `load-accounts` must have run against the target.

**Dry run (the default).** Writes nothing: no wallet, no ledger entry, no `id_map`. It prints the
target project ref parsed from `DATABASE_URL`, then counts and totals only (never a customer id,
Bubble id, email or name): customers with a balance, balance mismatches (reported, not blocking),
the loaded customers and their total, those left behind, those refused, shared customers, and open
invoices.

- **Left behind** (not loaded, not a refusal): no company points at the customer, the company is
  excluded (test accounts), the company has no member, or the company is not in `id_map`.
- **Refused.** Any of these stops `--apply`: a matched customer owes money; any open invoice exists
  in Stripe; a matched customer has a non-AUD balance, credit balance or open invoice; or one
  customer is named by two or more companies that would load.

**Apply.** `--apply --target-ref=<supabase project ref> --confirm-total=<minor units>` are required
together. `--target-ref` is checked against `DATABASE_URL` exactly as for `load-accounts`, before
anything is read. `--confirm-total` must equal the dry run's total, so the run posts only the figure
that was reviewed. Each wallet is one transaction: the wallet is created if missing, then one
`adjustment` entry is posted with key `adjustment:bubble-opening:<bubble company id>`. A re-run
reports those as `deduped` and changes nothing; a wallet already opened with a different amount is
a `conflict`, left as it is, and the run exits 1.

## Tests

```bash
pnpm --filter @balo/bubble-migration test   # unit tests
pnpm test:integration                       # includes landing-store and load-opening-balances integration tests (Docker)
```
