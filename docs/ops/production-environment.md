# Production environment — ops runbook

**Audience:** Yomi, as platform owner and on-call. Internal operations document, not customer-facing
help copy (that lives in `docs/help/`).

Provisions the production environment for Balo (BAL-675): a production database, a migration
landing database, production vendor accounts and keys, and the Railway and Vercel settings that tie
them together. The agents that wrote this runbook ran none of these steps: every account, key, DNS
record and dashboard change is yours.

For the vendor contracts behind individual steps, see `.claude/skills/daily-co/SKILL.md`
(§ Webhooks, § Domains and environments), `.claude/skills/stripe/SKILL.md` and
`.claude/skills/drizzle-schema/SKILL.md`. For the Daily domain mechanics see
`docs/ops/daily-domain-cutover.md`.

---

## Status and gating

| Phase                  | What it covers                                                        | When you can start                                           |
| ---------------------- | --------------------------------------------------------------------- | ------------------------------------------------------------ |
| **Phase 1, data tier** | Supabase `balo-migration` and `balo-prod`, R2 bucket, WorkOS, Mux     | Now.                                                         |
| **Phase 2, app tier**  | Railway rename and new `production`, DNS, Vercel, every vendor wiring | After BAL-304, BAL-302 and BAL-303 merge and staging exists. |

Phase 2 is written so you can run it later without re-deriving anything. Do not start it early: the
Railway rename in Phase 2 Step 1 changes what the live dev API is called.

**Production does not deploy on merge.** BAL-307 owns the promotion gate (merging to `main` deploys
staging; production needs an explicit promotion) and is not a gate for Phase 2. Until it ships, the
interim rule is in Phase 2 Steps 2 and 8: automatic deployments are off on the production Railway
service, and Vercel builds production as staged deployments that you promote by hand. Without it,
every merge to `main` would deploy to production and run `db:migrate` against `balo-prod`. This
interim rule is a review default from 2026-12-02, not a ruling: to gate Phase 2 on BAL-307 instead,
add it to the table above.

Per ADR-1026, production gets its own keys. Nothing is swapped in place: every account, key and
secret below is created fresh for production and never copied from dev or staging.

Today's topology, so you know what you are separating from:

- Railway has one environment, named `production`, and it serves **balo-dev** (the dev database).
- Vercel Production, Preview and Development all resolve to non-production data today.
- `balo.expert` still points at the Bubble app until BAL-80.

Where this ends up: three app databases, `balo-dev` (exists), `balo-staging` (BAL-304, not this
runbook) and `balo-prod`, plus `balo-migration`. The last one is a temporary landing database for
the Bubble export, deleted after cutover. It is not an environment.

---

## What "production" means today

Every production-only check in the code keys on `NODE_ENV === 'production'`. That value is also
true on dev, staging and Vercel previews:

- On Railway it is pinned inline in the start command (`railway.toml`, `startCommand`), so the dev
  API already runs as production. The inline pin is what counts: do **not** rely on a Railway
  service variable for it.
- On Vercel, `next build` sets it for every deployment, previews included.
- Nothing in the code reads `RAILWAY_ENVIRONMENT*` or `VERCEL_ENV`
  (`apps/api/src/services/seed/truncate.ts` refuses to, on purpose).

So renaming Railway `production` to `dev` changes **no code behaviour**, and dev, staging and
previews keep behaving as production. What makes production behave as production is the per-env
**values** in the matrix below. A real environment discriminator is BAL-302's job, not this
runbook's.

The `NODE_ENV` sites that matter for you:

| Behaviour                                             | Where                                                                            |
| ----------------------------------------------------- | -------------------------------------------------------------------------------- |
| `DEV_ALLOW_REAL_EMAIL` is inert (leave it unset)      | `apps/api/src/notifications/channels/email.adapter.ts`                           |
| Boot alerts for missing Daily secret and SMTP config  | `apps/api/src/index.ts`, `apps/api/src/lib/sentry-alert.ts`                      |
| Boot throws if `MEETING_NO_SHOW_FLOOR_MINUTES` is set | `apps/api/src/config/billing-floor.ts`                                           |
| Dev and seed routes are not registered                | `apps/api/src/app.ts`                                                            |
| AI client and transcript pipeline production branches | `apps/api/src/services/ai/client.ts`, `apps/api/src/jobs/transcript-pipeline.ts` |
| Web session and OAuth cookies get the `secure` flag   | `apps/web/src/lib/auth/actions/oauth.ts`                                         |

Prod-only settings you must get right by value, because nothing else will catch them:

- `DEV_ALLOW_REAL_EMAIL` unset.
- `MEETING_NO_SHOW_FLOOR_MINUTES` unset (the API refuses to boot otherwise).
- `EXPERT_SEARCH_AVAILABILITY_GATE=on` (an explicit opt-in, independent of `NODE_ENV`).
- `E2E_TEST_SECRET` unset on web (the test-login route returns 404 only when it is unset).
- `AIRWALLEX_ENV=prod`.

---

## Decisions (made 2026-12-02)

> **Decided — Yomi: D1, balo-prod compute and point-in-time recovery.**
> Create `balo-prod` on Micro compute with no PITR while it is empty. Before the migrated Bubble
> balances are loaded, which is also before any real money lands, move it to the smallest compute
> tier that offers PITR (Small at the time of writing; confirm in the dashboard) and switch on
> 7-day PITR. This database holds the credit ledger, so a restore point matters more than headroom.
> Both are billed by the hour and can be changed later, so the empty weeks do not need them.
> Size up further on measured load.
> Options considered: Micro with no PITR; Small with PITR (7 days) from day one; larger.

> **Decided — Yomi: D2, prod web hostname before BAL-80.**
> A `balo.expert` subdomain: `app.balo.expert`. The subdomain is the ruling; the name `app` is the
> working choice from the review, so if you pick another, replace it everywhere in this file.
> Options considered: `balo-web.vercel.app` as the Vercel Production target; a separate vercel.app
> alias.
> A subdomain keeps cookies first-party and gives WorkOS and Stripe (`return_url`) a stable URL
> that does not change shape at BAL-80. Apiroc does not argue for
> a subdomain: the connect nonce cookie's `Domain` is the **full hostname** of `APP_URL`
> (`calendarConnectCookieDomain()`, `packages/shared/src/calendar/connect-cookie.ts`), so the Apiroc
> callback must be on the same host as `APP_URL` on any host, subdomain or not.

What D2 changes, and what moves to `https://balo.expert` at BAL-80:

| Variable              | App  | Value under D2                                                                                                                                                                                                                                                                            |
| --------------------- | ---- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `APP_URL`             | both | `https://app.balo.expert`.                                                                                                                                                                                                                                                                |
| `NEXT_PUBLIC_APP_URL` | web  | `https://app.balo.expert`. The WorkOS redirect URI is `${NEXT_PUBLIC_APP_URL}/api/auth/callback` (`apps/web/src/lib/auth/actions/oauth.ts`). Inlined at build time: redeploy after any change.                                                                                            |
| `CORS_ORIGIN`         | API  | `https://app.balo.expert` (`apps/api/src/app.ts`).                                                                                                                                                                                                                                        |
| `APIROC_REDIRECT_URI` | API  | `https://app.balo.expert/auth/apiroc/callback`. `next.config.js` proxies that path to the API through the `API_URL` rewrite. Allowlist that URI in Apiroc. The rule is "same host as `APP_URL`", so it may stay on the web origin when `APP_URL` becomes `https://balo.expert` at BAL-80. |

The hostname itself is added to Vercel and DNS in Phase 2 Step 8. One setting outside the
variables moves at BAL-80 too: the `balo-files-prod` CORS rule (Phase 1 Step 3) allows only
`https://app.balo.expert`, so add `https://balo.expert` to it before `APP_URL` changes.

> **Decided — Yomi: D3, Ybug feedback widget for real clients.**
> Off at launch: leave `NEXT_PUBLIC_YBUG_ID` unset on the Vercel Production scope. Previews keep it.
> The widget loads wherever that variable is set
> (`apps/web/src/components/providers/ybug-widget.tsx`) and reads nothing else, so omitting the
> variable is the whole control.

**Data API and RLS (ruling, not a choice).** No migration enables row-level security on any table;
that is a recorded deviation (`packages/db/src/schema/admin-alerts.ts`). The apps never use
PostgREST. So you disable the Supabase Data API on `balo-prod` and `balo-migration` **before** the
first migrate. Follow-up ticket BAL-680 adds a migration enabling RLS (no policies) on every table.
Until BAL-680 merges, the Supabase security advisor will list every public table as lacking RLS.
That is expected, not a failure of this runbook. Supabase's RLS lint may also stop reporting once the Data API is off (unverified); the acceptance criterion is still owned by BAL-680.

---

## Environment matrix

**Prod-unique** is Y when the value must differ from dev and staging. **Phase** is P1 or P2.
Generate secrets with `openssl rand -base64 32` and store each in the password manager. Never write
a real value into the repo, a ticket or a chat.

Notes before the table:

- `SENTRY_DSN` on Vercel does not turn on browser error capture: browser Sentry reads
  `process.env.SENTRY_DSN` (`apps/web/instrumentation-client.ts`), which is not exposed to the
  client. Do not count on it.
- `NODE_ENV` is not in the tables: it is pinned inline in the start command (see `railway.toml`,
  header comment on `startCommand`). Do not add it as a service variable on production. Dev has one
  today (`production`; PR #432 notes it), which only dev's build and pre-deploy step see. Nothing in
  `packages/db`'s migrate path reads `NODE_ENV`, but the build difference is not verified here.
- `MIGRATION_DATABASE_URL` is a Railway service variable only. Never put it in a `.env` file.

### API (Railway)

| Variable                                                                                                                                                                                                                            | Source / how to obtain                                                                       | Prod-unique | Phase             |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- | ----------- | ----------------- |
| `DATABASE_URL`                                                                                                                                                                                                                      | `balo-prod` transaction pooler, port 6543.                                                   | Y           | P1 record, P2 set |
| `MIGRATION_DATABASE_URL`                                                                                                                                                                                                            | `balo-prod` session pooler, port 5432. Service variable only.                                | Y           | P1 record, P2 set |
| `REDIS_URL`                                                                                                                                                                                                                         | The new prod Redis created with the prod API service.                                        | Y           | P2                |
| `WORKOS_API_KEY`, `WORKOS_CLIENT_ID`                                                                                                                                                                                                | WorkOS production environment.                                                               | Y           | P1 create, P2 set |
| `BREVO_API_KEY`                                                                                                                                                                                                                     | Brevo, production key.                                                                       | Y           | P2                |
| `BREVO_SENDER_EMAIL`, `BREVO_SMS_SENDER`                                                                                                                                                                                            | Verified sender in Brevo; SMS sender id.                                                     | Y           | P2                |
| `BREVO_SMTP_HOST`, `BREVO_SMTP_PORT`, `BREVO_SMTP_USER`, `BREVO_SMTP_PASS`                                                                                                                                                          | Brevo SMTP login.                                                                            | Y           | P2                |
| `CALENDAR_INVITE_ORGANIZER_EMAIL`                                                                                                                                                                                                   | The organizer mailbox for calendar invites.                                                  | Y           | P2                |
| `DEV_ALLOW_REAL_EMAIL`                                                                                                                                                                                                              | Leave unset.                                                                                 | N           | P2                |
| `POSTHOG_API_KEY`, `POSTHOG_HOST`                                                                                                                                                                                                   | PostHog production project.                                                                  | Y           | P2                |
| `EXPERT_SEARCH_AVAILABILITY_GATE`                                                                                                                                                                                                   | `on` (`apps/api/src/lib/search-availability-gate.ts`).                                       | N           | P2                |
| `EXCHANGERATE_API_KEY`, `EXCHANGERATE_API_URL`                                                                                                                                                                                      | ExchangeRate-API account.                                                                    | Y           | P2                |
| `STRIPE_SECRET_KEY`                                                                                                                                                                                                                 | Stripe live restricted key, permissions per Phase 2 Step 4.                                  | Y           | P2                |
| `STRIPE_PUBLISHABLE_KEY`                                                                                                                                                                                                            | Stripe live publishable key.                                                                 | Y           | P2                |
| `STRIPE_WEBHOOK_SECRET`                                                                                                                                                                                                             | Signing secret of the live webhook endpoint (created disabled, Step 7).                      | Y           | P2                |
| `ANTHROPIC_API_KEY`                                                                                                                                                                                                                 | Anthropic production key.                                                                    | Y           | P2                |
| `TRANSCRIPT_CLEANUP_MODEL`, `TRANSCRIPT_SUMMARY_MODEL`, `PROJECT_BRIEF_MODEL`, `PROPOSAL_DRAFT_MODEL`                                                                                                                               | Leave unset: the code default applies.                                                       | N           | P2                |
| `DAILY_API_KEY`                                                                                                                                                                                                                     | New prod Daily domain's key (BAL-518).                                                       | Y           | P2                |
| `DAILY_WEBHOOK_SECRET`                                                                                                                                                                                                              | Generated. Also passed to Daily as `hmac`.                                                   | Y           | P2                |
| `MUX_TOKEN_ID`, `MUX_TOKEN_SECRET`                                                                                                                                                                                                  | Mux production environment.                                                                  | Y           | P1 create, P2 set |
| `MUX_SIGNING_KEY_ID`, `MUX_SIGNING_KEY_PRIVATE`                                                                                                                                                                                     | Mux production signing key pair. Same pair as web.                                           | Y           | P1 create, P2 set |
| `MUX_WEBHOOK_SECRET`                                                                                                                                                                                                                | Shown when you create the prod Mux webhook (Step 7).                                         | Y           | P2                |
| `OPS_NOTIFICATION_EMAIL`                                                                                                                                                                                                            | Set. Ops alerts are silent when it is unset.                                                 | Y           | P2                |
| `APIROC_API_KEY`, `APIROC_APP_ID`                                                                                                                                                                                                   | Apiroc production app.                                                                       | Y           | P2                |
| `APIROC_REDIRECT_URI`                                                                                                                                                                                                               | `https://app.balo.expert/auth/apiroc/callback`, same host as `APP_URL` (D2).                 | Y           | P2                |
| `APIROC_WEBHOOK_BASE_URL`                                                                                                                                                                                                           | `https://api.balo.expert`.                                                                   | Y           | P2                |
| `CALENDAR_ENCRYPTION_KEY`                                                                                                                                                                                                           | Generated. Password manager. Loss makes stored calendar tokens unreadable.                   | Y           | P2                |
| `INTERNAL_API_SECRET`                                                                                                                                                                                                               | Generated. Identical on web and API.                                                         | Y           | P2                |
| `PAYOUT_ENCRYPTION_KEY`                                                                                                                                                                                                             | Generated. Identical on web and API. Password manager. Loss makes payout details unreadable. | Y           | P2                |
| `R2_ACCOUNT_ID`                                                                                                                                                                                                                     | Same Cloudflare account as dev.                                                              | N           | P1                |
| `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`                                                                                                                                                                                          | API token scoped to `balo-files-prod` only.                                                  | Y           | P1                |
| `R2_BUCKET_NAME`                                                                                                                                                                                                                    | `balo-files-prod`.                                                                           | Y           | P1                |
| `AIRWALLEX_ENV`                                                                                                                                                                                                                     | `prod`.                                                                                      | Y           | P2                |
| `AIRWALLEX_CLIENT_ID_PROD`, `AIRWALLEX_API_KEY_PROD`, `AIRWALLEX_API_BASE_PROD`                                                                                                                                                     | Airwallex production credentials (`apps/api/src/services/airwallex/client.ts`).              | Y           | P2                |
| `AIRWALLEX_CLIENT_ID_DEMO`, `AIRWALLEX_API_KEY_DEMO`, `AIRWALLEX_API_BASE_DEMO`                                                                                                                                                     | Leave unset.                                                                                 | N           | P2                |
| `ABLY_API_KEY`                                                                                                                                                                                                                      | Key in the NEW production Ably app, publish-only: `{"notifications:*":["publish"]}`.         | Y           | P2                |
| `SENTRY_DSN`                                                                                                                                                                                                                        | Sentry production DSN for the API.                                                           | Y           | P2                |
| `AXIOM_TOKEN`, `AXIOM_DATASET`                                                                                                                                                                                                      | Production token and dataset or stream.                                                      | Y           | P2                |
| `APP_URL`, `CORS_ORIGIN`                                                                                                                                                                                                            | `https://app.balo.expert` (D2).                                                              | Y           | P2                |
| `PORT`                                                                                                                                                                                                                              | Leave unset: Railway supplies it.                                                            | N           | P2                |
| `LOG_LEVEL`                                                                                                                                                                                                                         | Leave unset. Never `debug` in production (`packages/shared/src/logging/index.ts`).           | N           | P2                |
| `RESOLVER_HORIZON_DAYS`, `MIN_CONSULTATION_MINUTES`                                                                                                                                                                                 | Leave unset: the code default applies.                                                       | N           | P2                |
| `MEETING_NO_SHOW_FLOOR_MINUTES`                                                                                                                                                                                                     | **Must be unset.** Boot throws otherwise.                                                    | N           | P2                |
| `MEETING_EXPERT_ABSENT_ALERT_MINUTES`, `MEETING_MISSED_CALL_MINUTES`, `MEETING_CLIENT_ABSENT_NUDGE_MINUTES`, `MEETING_IDLE_END_MINUTES`, `MEETING_OVERRUN_STOP_GRACE_MINUTES`, `CALL_NOW_RING_SECONDS`, `CALL_NOW_RING_SMS_SECONDS` | Leave unset: the code default applies.                                                       | N           | P2                |

### Web (Vercel, Production scope)

| Variable                                                                                                              | Source / how to obtain                                                                                                                             | Prod-unique | Phase |
| --------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- | ----------- | ----- |
| `APP_URL`, `NEXT_PUBLIC_APP_URL`                                                                                      | `https://app.balo.expert` (D2). `NEXT_PUBLIC_*` is inlined at build: redeploy.                                                                     | Y           | P2    |
| `API_URL`, `NEXT_PUBLIC_API_URL`                                                                                      | `https://api.balo.expert`.                                                                                                                         | Y           | P2    |
| `INTERNAL_API_SECRET`                                                                                                 | Same value as the API.                                                                                                                             | Y           | P2    |
| `DATABASE_URL`                                                                                                        | `balo-prod` transaction pooler, port 6543.                                                                                                         | Y           | P2    |
| `WORKOS_API_KEY`, `WORKOS_CLIENT_ID`                                                                                  | WorkOS production environment. Same as the API.                                                                                                    | Y           | P2    |
| `WORKOS_COOKIE_PASSWORD`                                                                                              | Generated.                                                                                                                                         | Y           | P2    |
| `STRIPE_PUBLISHABLE_KEY`, `NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY`                                                        | Stripe live publishable key.                                                                                                                       | Y           | P2    |
| `NEXT_PUBLIC_POSTHOG_KEY`, `NEXT_PUBLIC_POSTHOG_HOST`                                                                 | PostHog production project.                                                                                                                        | Y           | P2    |
| `POSTHOG_API_KEY`, `POSTHOG_HOST`                                                                                     | Same values as the API. Without the key, web's server-side tracking is silently off (`packages/analytics/src/server/posthog-server.ts`).           | Y           | P2    |
| `SENTRY_DSN`, `SENTRY_AUTH_TOKEN`                                                                                     | Sentry production DSN and auth token.                                                                                                              | Y           | P2    |
| `AXIOM_TOKEN`, `AXIOM_DATASET`                                                                                        | Production token and dataset or stream.                                                                                                            | Y           | P2    |
| `ABLY_API_KEY`                                                                                                        | Key in the NEW production Ably app, capabilities per Phase 2 Step 4. Distinct from the API's publish-only key.                                     | Y           | P2    |
| `NEXT_PUBLIC_YBUG_ID`                                                                                                 | Leave unset on Production (D3). Preview keeps it.                                                                                                  | N           | P2    |
| `NEXT_PUBLIC_DAILY_DOMAIN`                                                                                            | The prod Daily domain, `<domain>.daily.co`. Inlined at build: redeploy.                                                                            | Y           | P2    |
| `MUX_SIGNING_KEY_ID`, `MUX_SIGNING_KEY_PRIVATE`                                                                       | Same pair as the API.                                                                                                                              | Y           | P2    |
| `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET_NAME`                                         | Same bucket and token as the API (`apps/web/src/lib/storage/r2.ts`). Not in `apps/web/.env.example`.                                               | Y           | P2    |
| `R2_PUBLIC_URL`                                                                                                       | Leave unset: `apps/web/src/lib/storage/r2.ts` exports it but nothing consumes it, and r2.dev access is off.                                        | N           | P2    |
| `NEXT_PUBLIC_CDN_URL`                                                                                                 | `https://cdn.balo.expert` on `balo-files-prod` (Phase 1 Step 3), not an r2.dev URL (`apps/web/src/lib/storage/avatar-url.ts`). Not in the example. | Y           | P2    |
| `PAYOUT_ENCRYPTION_KEY`                                                                                               | Same value as the API. Web encrypts, API decrypts. Not in the example.                                                                             | Y           | P2    |
| `E2E_TEST_SECRET`                                                                                                     | **Must be unset.** The test-login route returns 404 only when it is unset (`apps/web/src/app/api/auth/test-login/route.ts`).                       | N           | P2    |
| `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `NEXT_PUBLIC_R2_PUBLIC_URL` | In the example but read by no code. Leave unset.                                                                                                   | N           | P2    |

### Migration runner only (your machine, never Railway or Vercel)

`packages/bubble-migration` loads no `.env` of its own and has no dry-run. Run it from the repo
root through dotenv, with a file you create outside the repo (see Phase 1 Step 1).

| Variable                         | Source / how to obtain                                                             | Prod-unique | Phase |
| -------------------------------- | ---------------------------------------------------------------------------------- | ----------- | ----- |
| `MIGRATION_LANDING_DATABASE_URL` | `balo-migration` URL. Checked when `extract` starts; limits in Phase 1 Step 1.     | Y           | P1    |
| `BUBBLE_API_TOKEN`               | Bubble API token for the BAL-671 live run (`packages/bubble-migration/README.md`). | Y           | P1    |
| `STRIPE_MIGRATION_READ_KEY`      | Read-only Stripe restricted key for `stripe-balance-report` (Phase 1 Step 1).      | Y           | P1    |

---

## Phase 1. Data tier

Runnable now.

### Step 1. Supabase `balo-migration`

Create a Supabase project named `balo-migration` in Sydney, Micro compute. In its settings, disable
the Data API before anything is migrated.

The migration landing database holds the raw Bubble export and nothing else. Delete it after
cutover.

Run the runner from the repo root with an env file you create outside the repo (and outside
iCloud-synced `~/Desktop` and `~/Documents`), `chmod 600`, deleted when you finish:

```bash
pnpm exec dotenv -e <absolute path to the migration env file> -- pnpm --filter @balo/bubble-migration check-drift
```

`check-drift` changes nothing and needs no credential (the other commands are `snapshot`, `extract`
and `stripe-balance-report`; `packages/bubble-migration/package.json`). It reads only Bubble's
public `/meta` endpoint and sends the token only when one is set
(`packages/bubble-migration/src/client.ts`), so a pass proves the dotenv wiring and that Bubble is
reachable. It proves neither the token nor the landing URL: both are first exercised by BAL-671's
`extract`.

`stripe-balance-report` (BAL-672) reports the credit balances Stripe holds, ahead of loading them
into `balo-prod`. It only reads. Its Stripe calls are fixed `GET`s to `/v1/customers` and
`/v1/invoices` (`packages/bubble-migration/src/stripe-read.ts`), and with `--join-landing=<run id>`
it also reads that run's company rows from the landing database. It writes its report to
`packages/bubble-migration/out/stripe-balance-<timestamp>/` on your machine.

- It needs `STRIPE_MIGRATION_READ_KEY` in the migration env file. Create a separate restricted key
  in the live Stripe account with Customers: Read and Invoices: Read and nothing else, and revoke it
  after the run.
- Do not reuse the API's restricted key (Phase 2 Step 4). The command refuses an `sk_` key but
  cannot tell whether an `rk_` key can write
  (`packages/bubble-migration/src/stripe-balance-command.ts`), and the API's key has Customers:
  Write.
- The report holds live per-customer balances. Delete its `out/stripe-balance-*` directory once you
  have reviewed the summary (`packages/bubble-migration/README.md`).

Verify:

- No app environment (Railway, Vercel, any `.env`) holds the landing URL. Credentials live only in
  the password manager and the migration env file.
- After the BAL-672 run, `STRIPE_MIGRATION_READ_KEY` is revoked in Stripe and gone from the
  migration env file, and the report directory is deleted.
- `MIGRATION_LANDING_DATABASE_URL` is in the migration env file, and its project ref is
  `balo-migration`'s (compare it with the Supabase dashboard before the first `extract`). Do this
  by eye, because `extract`'s two safety checks cannot tell an empty `balo-prod` from
  `balo-migration`. It refuses a landing URL that names the same database as `DATABASE_URL`
  (`packages/bubble-migration/src/landing-guard.ts`), but the migration env file holds no
  `DATABASE_URL`. Once connected it refuses a database that has `public.users` or
  `drizzle.__drizzle_migrations` (`assertNotAppDatabase`,
  `packages/bubble-migration/src/landing-store.ts`), but `balo-prod` has neither until Phase 2.
- Before BAL-671's run, `public` has no tables. After it, the only schema with tables, besides
  Supabase's own, is `bubble_raw`.

**Agent connectors.** After creating `balo-prod` and `balo-migration`, check whether the org-wide
Supabase, Vercel and WorkOS connectors your agents use can see them. Prefer a separate Supabase
organization for production and the landing database, or restrict the connector's scope, so an agent
session cannot reach production data.

### Step 2. Supabase `balo-prod`

Create a Supabase project named `balo-prod` in Sydney on Postgres 17, on Micro compute with no PITR
(D1). Set a fresh database password and keep it out of every non-prod environment. Disable the Data
API before the first migrate (see the ruling above).

Record the two pooler URLs in the password manager: port 6543 becomes `DATABASE_URL`, port 5432
becomes `MIGRATION_DATABASE_URL`.

Do not migrate or seed yet. The schema arrives through Railway's pre-deploy `db:migrate` (BAL-307)
in Phase 2, and `db:seed` follows it (BAL-673, reference data only; `packages/db/package.json`).

**Before the migrated Bubble balances are loaded** (D1), move `balo-prod` to the smallest compute
tier that offers PITR and switch on 7-day PITR. Do it while nothing depends on the database: expect
a short restart when compute changes (vendor behaviour, not verified here).

Verify:

- The Postgres major version matches balo-dev's.
- `public` has no tables.
- No dev or staging credential can connect to it.

### Step 3. Cloudflare R2 bucket

One bucket holds public-ish avatars (`avatars/<userId>/<uuid>.webp`, `apps/web/src/lib/storage/avatar.ts`)
**and** private case, meeting and proposal files (proposal keys are deterministic,
`apps/web/src/lib/storage/proposal-pdf.ts`). Avatars are served as
`${NEXT_PUBLIC_CDN_URL}/cdn-cgi/image/<params>/<key>` (`apps/web/src/lib/storage/avatar-url.ts`),
which needs a public custom domain on the bucket. A bucket-wide public domain would expose every
private file, so:

1. Create a bucket named `balo-files-prod` and an API token scoped to that bucket only.
2. Leave r2.dev public access **off**.
3. Add the WAF rule first, so the bucket is never public without it. On the `balo.expert` zone
   (Security rules, Custom rules), create a rule with action **Block** and this expression:

   ```text
   (http.host eq "cdn.balo.expert" and not starts_with(http.request.uri.path, "/avatars/") and not http.request.uri.path strict wildcard "/cdn-cgi/image/*/avatars/*")
   ```

   It lets through `/avatars/<key>` and `/cdn-cgi/image/<params>/avatars/<key>` and blocks
   everything else on that hostname. The zone is on the Free plan, which has no regex (`matches`)
   operator, so this is the wildcard form. The `/avatars/` arm keeps the resizer's own fetch of the
   source image working if Cloudflare evaluates rules on it (not verified), and letting avatars
   through directly is harmless: they are public. The wildcard is looser than a regex, because `*`
   also matches `/`. No private key contains `/avatars/` today: keys are built from ids and a
   random UUID (the `generate*Key` functions in `apps/web/src/lib/storage/`). The rule cannot reach
   the Bubble site: `balo.expert` and `www` are DNS-only records.

4. Bind `cdn.balo.expert` to the bucket as a custom domain, with minimum TLS 1.2. This is
   `NEXT_PUBLIC_CDN_URL` (`https://cdn.balo.expert`).
5. Add `cdn.balo.expert` to the zone's image transformation sources (Images & Stream,
   Transformations, `balo.expert`, Sources, Specified origins). Subdomains are not included
   automatically. Without it, every `/cdn-cgi/image/` request on the host fails with
   `ERROR 9401: Transformation origin is not in allowed origins list`. It is set to all paths
   (Yomi, 2026-12-06); restricting it to `/avatars` would add a second fence behind the WAF rule.
6. Add a bucket CORS rule allowing `PUT` from `https://app.balo.expert` only (D2), with
   `Content-Type` in the allowed headers: every presigned upload sets it
   (`apps/web/src/components/balo/document-uploader/upload-file.ts`,
   `apps/web/src/app/(dashboard)/expert/settings/_components/photo-upload.tsx`). At BAL-80, add
   `https://balo.expert` to the allowed origins before `APP_URL` moves, or every upload fails.

Verify:

- `balo-files` (the dev bucket) is untouched, and the new token cannot list it.
- A non-avatar key requested through the CDN host is blocked (403), both directly
  (`/proposals/<key>`) and through the resizer (`/cdn-cgi/image/<params>/proposals/<key>`).
- An avatar renders through the CDN host at `/cdn-cgi/image/<params>/avatars/<key>`.

**Status, 2026-12-07:** all six steps are done, and the two CDN checks passed. The API token is
scoped to `balo-files-prod` only (Object Read & Write). The first check rests on that scope as the
dashboard shows it: nobody has tried the token against `balo-files`. The avatar check left an empty
`avatars/` folder marker in the bucket.

The zone's Free plan includes 5,000 unique image transformations a month, shared by dev and
production. Watch it as avatars grow.

The dev bucket likely has the same exposure today. That is out of scope here and flagged in the PR.
The long-term fix is a separate public avatar bucket, which is a code change and not this ticket.

### Step 4. WorkOS production environment

WorkOS creates a production environment with every project, so there is nothing to create. It
starts locked and blank: no API key, no redirect URI, every sign-in method off, and shorter session
lengths than dev. Settings are per environment, and nothing carries over from Staging (dev).
Vendor behaviour below was read from WorkOS's, Google's and Microsoft's docs on 2026-12-06 and is
not otherwise verified here.

1. Unlock production by adding billing details in the WorkOS dashboard.
2. Create the production API key. It is shown once: store it as `WORKOS_API_KEY`.
   `WORKOS_CLIENT_ID` is shown beside it and is not a secret.
3. On the production application, set:
   - the default redirect URI to `https://app.balo.expert/api/auth/callback` (D2). Production
     accepts only `https`.
   - the password reset URL to `https://app.balo.expert/reset-password`
     (`apps/web/src/app/(auth)/reset-password/page.tsx`). The app only asks WorkOS for the reset
     (`apps/web/src/lib/auth/actions/forgot-password.ts`); WorkOS sends the email, and its link
     goes to this field.
   - the maximum session length to 90 days and the inactivity timeout to 30 days, leaving the
     access token at 5 minutes. The session cookie assumes 90 days (`SESSION_MAX_AGE_SECONDS`,
     `apps/web/src/lib/auth/session-config.ts`). Production starts at 7 days and 2 days.
4. Under Authentication, turn on what the app uses and nothing else:
   - Email and password, with email verification required and dev's password policy: minimum
     length 10 (`PASSWORD_MIN_LENGTH`, `apps/web/src/components/balo/auth/schemas.ts`), strength 3
     and the breached-password check.
   - Magic Auth (ADR-1059: a migrated user's first sign-in is an emailed code). The app has no
     email-code sign-in yet, so the setting does nothing until that is built.
   - Google and Microsoft (steps 5 and 6). The app offers no other provider
     (`apps/web/src/lib/auth/actions/oauth.ts`), so leave Apple off although dev has it on.
   - Leave passkeys, MFA and WorkOS impersonation off. Balo has its own admin impersonation
     (BAL-553), and the sign-in callback does not read WorkOS's impersonator marker
     (`apps/web/src/app/api/auth/callback/route.ts`). A session started from the WorkOS dashboard
     would look like the user's own and skip Balo's impersonation guards.

   Identity linking (ADR-1059) has no switch: WorkOS links sign-in methods that share a verified
   email.

5. Google (BAL-185). Dev runs on WorkOS's shared test credentials, which exist in Staging only, so
   production needs Balo's own:
   - In Google Cloud, create a project, set the Google Auth Platform's user type to External,
     publish it to production, and create an OAuth client of type Web application.
   - In WorkOS (Authentication, Providers, Google), enable Google with that client's ID and
     secret. Leave "Return Google OAuth tokens" off and the scopes at email and profile: sensitive
     scopes bring Google's scope verification and its 100-user cap.
   - From the same row, set up the custom Google OAuth domain `auth.balo.expert`, so Google's
     screen names Balo's domain and not `workos.com`. It needs two records on the `balo.expert`
     zone: a DNS-only CNAME `auth` to `cname.workos-dns.com`, and the TXT record WorkOS shows for
     `_workos-challenge.auth`. Then add the redirect URI WorkOS shows to the Google client.
   - Google shows the Balo name and logo only after brand verification. That needs a public home
     page and privacy policy on a domain verified in Search Console (`balo.expert` is), and no
     authorised domain Balo cannot verify: remove the `auth.workos.com` redirect URI and
     `workos.com` first. Use `https://app.balo.expert` and `https://app.balo.expert/privacy`
     (BAL-681) once Phase 2 is live. `balo-web.vercel.app` is dev and must not be used.
6. Microsoft (BAL-185). Register an app in Microsoft Entra with supported account types "Accounts
   in any organizational directory and personal Microsoft accounts", the WorkOS redirect URI as a
   Web platform, the optional claims `email`, `family_name` and `given_name`, and a client secret.
   The secret lasts 24 months at most, so diarise its rotation. Enter the client ID and secret in
   WorkOS (Authentication, Providers, Microsoft). WorkOS enables personal accounts only by
   default: ask WorkOS support to enable work and school accounts, which is what Balo's clients
   sign in with. BAL-185 covers personal accounts only and is out of date on this.
7. Decide who the sign-in emails come from before BAL-80. WorkOS sends the verification, reset and
   Magic Auth emails itself, from `workos-mail.com` unless a custom email domain (a paid add-on) or
   a custom email provider is configured. Brevo is not among the providers WorkOS supports.

Verify, in the WorkOS dashboard's production environment:

- One API key exists, and its value is in the password manager only.
- The default redirect URI and the password reset URL are the `app.balo.expert` ones, and the
  session lengths read 90 days and 30 days.
- Google and Microsoft show as enabled with Balo's own credentials, and Google's redirect URI
  starts with `https://auth.balo.expert/`.
- In Phase 2: a sign-up by email and one by each provider completes on `app.balo.expert`, and a
  password reset email links to `app.balo.expert`. None of this can be tested end to end before
  the web app is deployed.

The production `WORKOS_CLIENT_ID` always differs from dev's, so comparing them proves nothing.

**Status, 2026-12-07:** production is unlocked, the API key exists, and Google is enabled with
Balo's own client on `auth.balo.expert`. Still open: steps 3 and 4 (no redirect URI or reset URL,
sessions at 7 and 2 days, password and Magic Auth off), Microsoft, the sender decision, and
Google's brand verification.

### Step 5. Mux production environment

In Mux, switch to (or create) the production environment. Create the access token
(`MUX_TOKEN_ID`, `MUX_TOKEN_SECRET`) and the signing key pair (`MUX_SIGNING_KEY_ID`,
`MUX_SIGNING_KEY_PRIVATE`).

Verify: the dashboard's environment switcher shows these keys under the production environment.

**Status, 2026-12-06:** done. Production has one access token (Mux Video) and one signing key, and
Development is unchanged. The token list does not show read against write: creating an asset needs
write, which the first recorded session in Phase 2 proves.

---

## Phase 2. App tier

**Gated:** start only after BAL-304, BAL-302 and BAL-303 merge and staging exists. Every step ends
with a verify line. Order matters: the API must be live at `api.balo.expert` before any vendor
webhook is registered against it.

Production does not deploy on merge (see Status and gating). Steps 2 and 8 switch that off, and
every release goes API first, then web.

### Step 1. Rename the Railway environment `production` to `dev`

It serves balo-dev, so the name is wrong today. Per the section on what production means, the
rename changes no code behaviour.

Verify:

- The dev API is healthy at its domain.
- If the generated domain changed, update every dev webhook that points at it: Daily, Mux, Stripe
  test mode and Apiroc (webhook and redirect). For Daily, `sync` cannot do it alone: it refuses
  while a subscription points at a different url and never modifies or deletes one, and a domain
  allows one subscription (`apps/api/src/services/daily/webhook-subscription.ts`). The old
  subscription here is dev's own, so delete it first through Daily's REST API
  (`DELETE /v1/webhooks/<uuid>`; `scripts/daily-webhook.ts verify` prints the uuid; vendor
  behaviour, not verified here). Never do that on `getbalo`. Then run
  `pnpm --filter api exec dotenv -e <dev-env-file> -- tsx scripts/daily-webhook.ts sync --url <url>`
  as a dry run, and again with `--apply`.
- The BAL-625 `RAILWAY_TOKEN` handling in the last section is read and applied.

### Step 2. Create the new Railway `production` environment

Create an **empty** environment. Never use Duplicate: it copies dev's variables, including
`DATABASE_URL`. Check that Railway PR environments are not based on `production`.

Add the API service and its own Redis, and set the service settings by hand, from `railway.toml`:

| Setting            | Value                                                       |
| ------------------ | ----------------------------------------------------------- |
| Build command      | `pnpm install --frozen-lockfile && pnpm build --filter api` |
| Start command      | `TZ=UTC NODE_ENV=production node apps/api/dist/index.js`    |
| Pre-deploy         | `pnpm --filter @balo/db db:migrate`                         |
| Pre-deploy timeout | 600 seconds                                                 |
| Replicas           | 1                                                           |
| Healthcheck path   | `/health`                                                   |
| Restart policy     | On failure, up to 10 retries                                |
| Region             | Set explicitly                                              |
| Source             | `yomi-balo/balo-app`, branch `main`, root directory `/`     |
| Auto-deploy        | **Disabled** (interim rule until BAL-307)                   |
| Builder            | Railpack                                                    |
| Watch paths        | `apps/api/**`, `packages/**`                                |
| Static outbound IP | Enabled (BAL-206). Record the address for BAL-207.          |

`railway.toml` is no longer read after 2026-12-01, so a new environment will not pick any of this
up by itself. The Source, Builder and Watch paths rows are the live dev service's values, as
recorded in PR #432's `.railway/railway.ts`. Keep `TZ` and `NODE_ENV` inline in the start command,
never as service variables.

**Deploys are manual until BAL-307.** Disable automatic deployments in the service's Settings, next
to the trigger branch, so a merge to `main` does nothing to production. To release, run Deploy
Latest Commit on the API first (its pre-deploy step runs the migrations), confirm `/health`, then
promote web (Step 8). The order matters: a web build that reads a column before its migration has
run fails reads of that table (BAL-307, from the BAL-617 review).

The static outbound IP belongs to this service, and it may differ from dev's. It is the address
BAL-207 allowlists on the Airwallex production key.

Verify:

- The Railway settings screen matches every row above.
- The environment's variable list was empty before you added anything.
- Automatic deployments read as disabled on the production service, and the next merge to `main`
  starts no production deployment.
- After Step 6, `POST /dev/seed/reset` on the prod API returns 404 (dev routes are not registered
  when `NODE_ENV` is `production`, `apps/api/src/app.ts`).

### Step 3. Generate secrets

Generate each with `openssl rand -base64 32`: `INTERNAL_API_SECRET`, `WORKOS_COOKIE_PASSWORD`,
`PAYOUT_ENCRYPTION_KEY`, `CALENDAR_ENCRYPTION_KEY`, `DAILY_WEBHOOK_SECRET`. Set
`INTERNAL_API_SECRET` and `PAYOUT_ENCRYPTION_KEY` identically on web and API.

Verify:

- The password manager holds entries for both encryption keys. Losing either makes stored data
  unreadable.
- Every generated value differs from dev's and staging's.

### Step 4. Vendor accounts and keys

Create each production account or key now, and store it in the password manager. Registering
webhooks against `api.balo.expert` waits for Step 7.

**Stripe live.** Same Stripe account as the Bubble app (ADR-1061), so changes you make there affect
Bubble. Create a restricted secret key with exactly these permissions, matched to what
`apps/api/src/services/stripe` calls, and nothing else:

| Resource       | Permission | Used for                                        |
| -------------- | ---------- | ----------------------------------------------- |
| Customers      | Write      | `customers.create`, `customers.update`          |
| PaymentIntents | Write      | `paymentIntents.create`, `.retrieve`, `.list`   |
| SetupIntents   | Write      | `setupIntents.create`, `.retrieve`              |
| PaymentMethods | Write      | `paymentMethods.attach`, `.detach`, `.retrieve` |
| Charges        | Read       | `charges.retrieve`                              |
| Balance        | Read       | expanded `balance_transaction`                  |

The Balance row is easy to miss. `retrieveSettlement` (`apps/api/src/services/stripe/charges.ts`)
expands `balance_transaction` on the charge to read the settled amount, and a restricted key that
cannot read an expanded object is reported to fail the whole call. Stripe's permission reference
lists balance transactions under `balance_read`; the dashboard label, and whether the expansion
needs exactly that permission, are not verified here.

**Prove the permission set before you create the live key.** A missing permission cannot show at
deploy: the Stripe client is built on first use, and the live webhook stays disabled until BAL-309.
The first place it would surface is the first live top-up, as money charged and not credited. So:

1. In the Stripe test environment dev uses today, create a restricted key with exactly the rows
   above.
2. Put it on dev as `STRIPE_SECRET_KEY`. Run one credit top-up end to end (card charged, webhook
   delivered, wallet credited), then add and remove a saved card.
3. If Stripe returns a permission error, it names the missing permission. Add that one, rerun, and
   add the same row to the table above.
4. Restore dev's usual key, then create the live restricted key with the proven set.

Also take the live publishable key.

**Daily.** Create the new prod Daily domain, paired with `balo-prod` (BAL-518); `balo2` stays with
balo-dev. Recording needs **no** domain setting: it is set per room when the room is created
(`apps/api/src/services/daily/rooms.ts`; `docs/ops/daily-domain-cutover.md`).

**Apiroc.** Create the production Apiroc app and allowlist
`https://app.balo.expert/auth/apiroc/callback` (D2). Add the API-host callback only if you later put
`APP_URL` and the API on the same host.

**Ably.** Create a **new** Ably app for production. Never put production keys in the dev app. Web
key: the web app only mints subscribe tokens (`capability` is `['subscribe']` per channel,
`apps/web/src/lib/realtime/mint-subscribe-token.ts`) and also publishes server-side
(`apps/web/src/lib/realtime/`), so grant that key subscribe and publish on the channel namespaces
listed in `apps/web/src/lib/realtime/channels.ts` — one namespace wildcard each,
`{"conversation:*":["publish","subscribe"],"meeting:*":["publish","subscribe"],"typing:*":["publish","subscribe"],"notifications:*":["publish","subscribe"]}`,
never the bare `*`. API key: publish only,
`{"notifications:*":["publish"]}`.

**Brevo.** Production API key and SMTP login, a verified sender, and the organizer email.

**Airwallex.** Production credentials. The allowlist (BAL-207) takes the static outbound IP of the
new production API service (Step 2), not dev's.

**Anthropic, ExchangeRate-API, PostHog, Sentry (API and web), Axiom.** Production keys or streams.

**Mux.** Already done in Phase 1 Step 5; its webhook comes in Step 7.

Verify: no value equals the dev one, and the Ably production app is a different app from dev's.

### Step 5. Set the API variables and deploy

Set the full API variable table from the matrix on the new Railway `production` environment. Two
things crash the boot, so check them first:

- `APP_URL` must be set (`assertAppUrlSetInProduction`, `apps/api/src/index.ts`): it is the Stripe
  `return_url`, so an unset value throws.
- `MEETING_NO_SHOW_FLOOR_MINUTES` must be unset; if set, boot throws
  (`assertNoShowFloorOverrideUnsetInProduction`). These are the only two boot-time asserts in
  `index.ts`.

`ANTHROPIC_API_KEY` is also required in production, but it throws when the first AI client is built
(`apps/api/src/services/ai/client.ts`), not at boot.

The Data API on `balo-prod` must already be off (Phase 1 Step 2): the pre-deploy step migrates into
it. Deploy. Pre-deploy runs `db:migrate` into `balo-prod` (BAL-307).

Then seed the reference data from your machine, from the repo root, with the prod env file (an
absolute path, `chmod 600`, outside the repo and outside iCloud-synced folders, deleted when you
finish; or inject it from the password-manager CLI):

```bash
pnpm --filter @balo/db exec dotenv -e <absolute path to prod env file> -- tsx src/seed.ts
```

Never put production values in `packages/db/.env`, and never pass `DATABASE_URL=` inline: it lands in
shell history. The seed is reference data only (BAL-673).

`dotenv` does not replace a variable that is already exported in your shell (that needs `-o`), so
confirm `DATABASE_URL` is not exported before you run the seed. Otherwise it silently seeds whatever
that variable points at.

Verify, in the Railway deploy logs:

- No throw at boot, and `/health` returns 200 on the Railway-generated domain.
- No boot error or warning for `DAILY_API_KEY`, `DAILY_WEBHOOK_SECRET`, `OPS_NOTIFICATION_EMAIL`,
  SMTP, `MUX_TOKEN_ID` or `MUX_TOKEN_SECRET`.
- Expected until Step 7: boot reports `MUX_WEBHOOK_SECRET` missing, and `/webhooks/daily` answers 503
  if `DAILY_WEBHOOK_SECRET` is not yet set. Set `DAILY_WEBHOOK_SECRET` now (Step 3) so Daily is clean.

Verify the seed:

- It ends with `[reference] Seed complete.` and its counts.
- One of the seeded tables, for example `verticals`, has rows in `balo-prod`.

### Step 6. DNS for `api.balo.expert`

Confirm the name is free, then point `api.balo.expert` at the new Railway production service.
`balo.expert` itself stays on Bubble until BAL-80.

Verify: `dig api.balo.expert` resolves, TLS is issued, and `https://api.balo.expert/health` returns 200.

### Step 7. Register webhooks (API is live now)

**Stripe.** Stripe cannot create an endpoint already disabled. Create the endpoint
`https://api.balo.expert/webhooks/stripe` (`apps/api/src/routes/stripe/webhook.ts`) subscribed to
exactly these seven event types (`apps/api/src/services/stripe/dispatch.ts`), **disable it
immediately**, then copy its signing secret into `STRIPE_WEBHOOK_SECRET`:

1. `payment_intent.succeeded`
2. `payment_intent.payment_failed`
3. `setup_intent.succeeded`
4. `setup_intent.setup_failed`
5. `charge.dispute.created`
6. `payment_method.automatically_updated`
7. `payment_method.detached`

When you create the endpoint, set its API version to `2026-06-24.dahlia`, the version pinned as
`STRIPE_API_VERSION` in `apps/api/src/lib/stripe.ts` (use the value in that file if the pin has
moved). The handlers read `event.data.object` directly, and this is the Bubble app's account, whose
default version may be older.

The last two ship dead unless they are enabled on the endpoint: the repo has no allow-list, so the
subscribed set is Stripe Dashboard configuration. Leave it disabled: this is the Bubble app's Stripe
account, so live Bubble charge events would otherwise reach Balo and raise the
"money charged but not credited" error (`dispatch.ts`). BAL-309 enables it at cutover.

**Daily.** With `DAILY_API_KEY` and `DAILY_WEBHOOK_SECRET` already set on the API in Step 5,
register the webhook against a file holding the same two production values
(`NEXT_PUBLIC_DAILY_DOMAIN` is a web variable, set in Step 8; the script does not read it):

```bash
pnpm --filter api exec dotenv -e <prod-env-file> -- tsx scripts/daily-webhook.ts sync --url https://api.balo.expert/webhooks/daily
pnpm --filter api exec dotenv -e <prod-env-file> -- tsx scripts/daily-webhook.ts sync --url https://api.balo.expert/webhooks/daily --apply
```

The first command is a dry run. `sync` refuses when the domain already has a webhook pointing at a
different url, and never modifies or deletes another subscription
(`apps/api/src/services/daily/webhook-subscription.ts`). The prod-env file follows the same rules as
the seed file above: absolute path, `chmod 600`, outside the repo and iCloud-synced folders, deleted
after.

**Mux.** Create a webhook for `https://api.balo.expert/webhooks/mux` in the Mux production
environment, and store its signing secret as `MUX_WEBHOOK_SECRET`. Redeploy the API.

Verify:

- Stripe endpoint status reads Disabled.
- `scripts/daily-webhook.ts verify` exits 0 (see Steps 5 and 8 of the Daily cutover runbook).
- After the redeploy, the boot log has no `MUX_WEBHOOK_SECRET` message.

### Step 8. Vercel Production scope

Add the D2 hostname first: add `app.balo.expert` to the balo-web project as a Production domain,
and create the DNS record Vercel shows for it on `balo.expert`'s DNS. The root stays on Bubble until
BAL-80.

Then stage production builds (interim rule until BAL-307): in the project's Settings, under
Environments, Production, turn off **Auto-assign Custom Production Domains**. A merge to `main` then
builds a production deployment but does not put it on `app.balo.expert`; you promote it by hand
after the API release (Step 2). A staged build still runs on production values at its generated URL,
so check that Deployment Protection covers it.

Put the production values from the web table on balo-web's **Production** scope only. Preview and
Development keep dev values. For a variable that already exists with all scopes ticked, untick
Production on the existing entry, then add a **new** Production-only entry and mark it Sensitive.
Redeploy: `NEXT_PUBLIC_*` values are inlined at build.

Verify:

- Open each variable and read its environment list: no production value is on Preview or
  Development, and `E2E_TEST_SECRET` is absent from Production.
- Web sign-in completes on `https://app.balo.expert`.
- Auto-assign Custom Production Domains reads off, and the next merge to `main` shows as Staged.
- `NEXT_PUBLIC_YBUG_ID` is absent from Production (D3).
- The Supabase security advisor lists tables without RLS, and nothing else you did not expect. That
  finding is expected until BAL-680.

---

## Post-merge checklist (acceptance criteria)

Phase 1:

- [ ] **AC 1** Both Supabase projects exist, and no dev or staging credential reaches either.
- [ ] **AC 2** `MIGRATION_LANDING_DATABASE_URL` is available to the BAL-671 runner.
- [ ] **AC 3** `balo-files-prod` exists and its token cannot reach `balo-files`.
- [ ] **AC 4** The Data API is disabled on `balo-prod` and `balo-migration`.

Phase 2:

- [ ] **AC 5** Web and API boot on production-only credentials (Steps 3 to 8).
- [ ] **AC 6** No production credential exists in dev, staging or Preview (Steps 1 and 8).
- [ ] **AC 7** The Stripe live webhook exists, is disabled, and lists all seven event types (Step 7).
- [ ] **AC 8** The Supabase advisor shows no table without RLS. Blocked on BAL-680; until then the
      findings are expected.

From the 2026-12-02 decisions and review:

- [ ] **D1** `balo-prod` is on a PITR-capable compute tier with 7-day PITR on, before the migrated
      Bubble balances are loaded.
- [ ] The restricted Stripe key's permission set was proven in a test environment before the live
      key was created (Phase 2 Step 4).
- [ ] Production does not deploy on merge: Railway automatic deployments are disabled and Vercel
      production builds are staged (Phase 2 Steps 2 and 8), until BAL-307.

Added 2026-12-07:

- [ ] WorkOS production has its redirect URI, reset URL, session lengths and sign-in methods set,
      and WorkOS support has enabled Microsoft work and school accounts (Phase 1 Step 4).
- [ ] The sender of the sign-in emails is decided before BAL-80 (Phase 1 Step 4).
- [ ] `STRIPE_MIGRATION_READ_KEY` is revoked and its report directory deleted after the BAL-672
      run (Phase 1 Step 1).

---

## When PR #432 (BAL-625) merges

PR #432 moves Railway settings into `.railway/railway.ts`. This runbook does not depend on it. When it
merges:

- It deletes `railway.toml`. Every pointer to that file in this runbook then means
  `.railway/railway.ts`.
- Reconcile the settings it manages with Phase 2 Step 2. Its config is a partial that owns only
  `service.balo-app`, applied with a token scoped to one environment, so whether the hand-set
  production service comes under it is your call.
- Railway tokens bind to an environment id, so after the rename `RAILWAY_TOKEN` still targets the
  renamed `dev` environment, not the new production one (confirm in the dashboard; this is vendor
  behaviour and not verified here). Keep that token non-production. Apply production changes by hand,
  or behind a GitHub environment with a required reviewer. Never give a `pull_request` job a
  production-scoped token.
