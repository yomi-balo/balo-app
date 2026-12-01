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

Per ADR-1026, production gets its own keys. Nothing is swapped in place: every account, key and
secret below is created fresh for production and never copied from dev or staging.

Today's topology, so you know what you are separating from:

- Railway has one environment, named `production`, and it serves **balo-dev** (the dev database).
- Vercel Production, Preview and Development all resolve to non-production data today.
- `balo.expert` still points at the Bubble app until BAL-80.

---

## What "production" means today

Every production-only check in the code keys on `NODE_ENV === 'production'`. That value is also
true on dev, staging and Vercel previews:

- On Railway it is pinned in the start command (`railway.toml`, `startCommand`), so the dev API
  already runs as production. Do **not** set `NODE_ENV` as a Railway service variable.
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

## Decisions for you

> **Decision — Yomi: D1, balo-prod compute and point-in-time recovery.**
> Options: Micro with no PITR; Small with PITR (7 days); larger.
> Recommendation: the smallest compute tier that offers PITR, with PITR switched on before the first
> real money lands. This database holds the credit ledger, so a restore point matters more than
> headroom. Size up on measured load.

> **Decision — Yomi: D2, prod web hostname before BAL-80.**
> Options: `balo-web.vercel.app` as the Vercel Production target; a `balo.expert` subdomain such as
> `app.balo.expert`; a separate vercel.app alias.
> Recommendation: a `balo.expert` subdomain. It keeps cookies first-party and gives WorkOS and
> Stripe (`return_url`) a stable URL that does not change shape at BAL-80. Apiroc does not argue for
> a subdomain: the connect nonce cookie's `Domain` is the **full hostname** of `APP_URL`
> (`calendarConnectCookieDomain()`, `packages/shared/src/calendar/connect-cookie.ts`), so the Apiroc
> callback must be on the same host as `APP_URL` on any host, subdomain or not.

What D2 changes, and what moves to `https://balo.expert` at BAL-80:

| Variable              | App  | Value under D2                                                                                                                                                                                                                                                                                                                   |
| --------------------- | ---- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `APP_URL`             | both | The chosen prod web origin.                                                                                                                                                                                                                                                                                                      |
| `NEXT_PUBLIC_APP_URL` | web  | The chosen prod web origin. The WorkOS redirect URI is `${NEXT_PUBLIC_APP_URL}/api/auth/callback` (`apps/web/src/lib/auth/actions/oauth.ts`). Inlined at build time: redeploy after any change.                                                                                                                                  |
| `CORS_ORIGIN`         | API  | The chosen prod web origin (`apps/api/src/app.ts`).                                                                                                                                                                                                                                                                              |
| `APIROC_REDIRECT_URI` | API  | `<prod web origin>/auth/apiroc/callback` on any test host, `app.balo.expert` included. `next.config.js` proxies that path to the API through the `API_URL` rewrite. Allowlist that URI in Apiroc. The rule is "same host as `APP_URL`", so it may stay on the web origin when `APP_URL` becomes `https://balo.expert` at BAL-80. |

> **Decision — Yomi: D3, Ybug feedback widget for real clients.**
> The widget loads wherever `NEXT_PUBLIC_YBUG_ID` is set (`apps/web/src/components/providers/ybug-widget.tsx`).
> It reads nothing else, so the control is setting or omitting that variable on the Vercel
> Production scope.
> Options: omit it; set it.
> Recommendation: omit it at launch. Previews keep it.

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
- `NODE_ENV` is never a Railway service variable (see `railway.toml`, header comment on `startCommand`).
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
| `APIROC_REDIRECT_URI`                                                                                                                                                                                                               | `<prod web origin>/auth/apiroc/callback`, same host as `APP_URL` (per D2).                   | Y           | P2                |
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
| `APP_URL`, `CORS_ORIGIN`                                                                                                                                                                                                            | Per D2.                                                                                      | Y           | P2                |
| `PORT`                                                                                                                                                                                                                              | Leave unset: Railway supplies it.                                                            | N           | P2                |
| `LOG_LEVEL`                                                                                                                                                                                                                         | Leave unset. Never `debug` in production (`packages/shared/src/logging/index.ts`).           | N           | P2                |
| `RESOLVER_HORIZON_DAYS`, `MIN_CONSULTATION_MINUTES`                                                                                                                                                                                 | Leave unset: the code default applies.                                                       | N           | P2                |
| `MEETING_NO_SHOW_FLOOR_MINUTES`                                                                                                                                                                                                     | **Must be unset.** Boot throws otherwise.                                                    | N           | P2                |
| `MEETING_EXPERT_ABSENT_ALERT_MINUTES`, `MEETING_MISSED_CALL_MINUTES`, `MEETING_CLIENT_ABSENT_NUDGE_MINUTES`, `MEETING_IDLE_END_MINUTES`, `MEETING_OVERRUN_STOP_GRACE_MINUTES`, `CALL_NOW_RING_SECONDS`, `CALL_NOW_RING_SMS_SECONDS` | Leave unset: the code default applies.                                                       | N           | P2                |

### Web (Vercel, Production scope)

| Variable                                                                                                              | Source / how to obtain                                                                                                                             | Prod-unique | Phase |
| --------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- | ----------- | ----- |
| `APP_URL`, `NEXT_PUBLIC_APP_URL`                                                                                      | Per D2. `NEXT_PUBLIC_*` is inlined at build: redeploy.                                                                                             | Y           | P2    |
| `API_URL`, `NEXT_PUBLIC_API_URL`                                                                                      | `https://api.balo.expert`.                                                                                                                         | Y           | P2    |
| `INTERNAL_API_SECRET`                                                                                                 | Same value as the API.                                                                                                                             | Y           | P2    |
| `DATABASE_URL`                                                                                                        | `balo-prod` transaction pooler, port 6543.                                                                                                         | Y           | P2    |
| `WORKOS_API_KEY`, `WORKOS_CLIENT_ID`                                                                                  | WorkOS production environment. Same as the API.                                                                                                    | Y           | P2    |
| `WORKOS_COOKIE_PASSWORD`                                                                                              | Generated.                                                                                                                                         | Y           | P2    |
| `STRIPE_PUBLISHABLE_KEY`, `NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY`                                                        | Stripe live publishable key.                                                                                                                       | Y           | P2    |
| `NEXT_PUBLIC_POSTHOG_KEY`, `NEXT_PUBLIC_POSTHOG_HOST`                                                                 | PostHog production project.                                                                                                                        | Y           | P2    |
| `SENTRY_DSN`, `SENTRY_AUTH_TOKEN`                                                                                     | Sentry production DSN and auth token.                                                                                                              | Y           | P2    |
| `AXIOM_TOKEN`, `AXIOM_DATASET`                                                                                        | Production token and dataset or stream.                                                                                                            | Y           | P2    |
| `ABLY_API_KEY`                                                                                                        | Key in the NEW production Ably app, capabilities per Phase 2 Step 4. Distinct from the API's publish-only key.                                     | Y           | P2    |
| `NEXT_PUBLIC_YBUG_ID`                                                                                                 | Per D3.                                                                                                                                            | Y           | P2    |
| `NEXT_PUBLIC_DAILY_DOMAIN`                                                                                            | The prod Daily domain, `<domain>.daily.co`. Inlined at build: redeploy.                                                                            | Y           | P2    |
| `MUX_SIGNING_KEY_ID`, `MUX_SIGNING_KEY_PRIVATE`                                                                       | Same pair as the API.                                                                                                                              | Y           | P2    |
| `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET_NAME`, `R2_PUBLIC_URL`                        | Same bucket and token as the API (`apps/web/src/lib/storage/r2.ts`). Not in `apps/web/.env.example`.                                               | Y           | P2    |
| `NEXT_PUBLIC_CDN_URL`                                                                                                 | Custom CDN domain bound to `balo-files-prod` (Phase 1 Step 3), never an r2.dev URL (`apps/web/src/lib/storage/avatar-url.ts`). Not in the example. | Y           | P2    |
| `PAYOUT_ENCRYPTION_KEY`                                                                                               | Same value as the API. Web encrypts, API decrypts. Not in the example.                                                                             | Y           | P2    |
| `E2E_TEST_SECRET`                                                                                                     | **Must be unset.** The test-login route returns 404 only when it is unset (`apps/web/src/app/api/auth/test-login/route.ts`).                       | N           | P2    |
| `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `NEXT_PUBLIC_R2_PUBLIC_URL` | In the example but read by no code. Leave unset.                                                                                                   | N           | P2    |

### Migration runner only (your machine, never Railway or Vercel)

`packages/bubble-migration` loads no `.env` of its own and has no dry-run. Run it from the repo
root through dotenv, with a file you create outside the repo (see Phase 1 Step 1).

| Variable                         | Source / how to obtain                                                              | Prod-unique | Phase |
| -------------------------------- | ----------------------------------------------------------------------------------- | ----------- | ----- |
| `MIGRATION_LANDING_DATABASE_URL` | `balo-migration` URL. Enforced by `packages/bubble-migration/src/landing-guard.ts`. | Y           | P1    |
| `BUBBLE_API_TOKEN`               | Bubble API token for the BAL-671 live run (`packages/bubble-migration/README.md`).  | Y           | P1    |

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

`check-drift` is the only read-only command (the others are `snapshot` and `extract`;
`packages/bubble-migration/package.json`). It reads only Bubble (`BUBBLE_API_TOKEN`), so it proves the token, not the landing URL; the landing URL is first exercised by BAL-671's `extract`.

Verify:

- No app environment (Railway, Vercel, any `.env`) holds the landing URL. Credentials live only in
  the password manager and the migration env file.
- `MIGRATION_LANDING_DATABASE_URL` is in the migration env file, and the landing guard
  (`packages/bubble-migration/src/landing-guard.ts`) accepts it when `extract` starts (it refuses a
  URL that looks like dev, staging or production).
- Before BAL-671's run, `public` has no tables. After it, the only schema with tables, besides
  Supabase's own, is `bubble_raw`.

**Agent connectors.** After creating `balo-prod` and `balo-migration`, check whether the org-wide
Supabase, Vercel and WorkOS connectors your agents use can see them. Prefer a separate Supabase
organization for production and the landing database, or restrict the connector's scope, so an agent
session cannot reach production data.

### Step 2. Supabase `balo-prod`

Create a Supabase project named `balo-prod` in Sydney on Postgres 17, with the compute and PITR you
chose in D1. Set a fresh database password and keep it out of every non-prod environment. Disable
the Data API before the first migrate (see the ruling above).

Record the two pooler URLs in the password manager: port 6543 becomes `DATABASE_URL`, port 5432
becomes `MIGRATION_DATABASE_URL`.

Do not migrate or seed yet. The schema arrives through Railway's pre-deploy `db:migrate` (BAL-307)
in Phase 2, and `db:seed` follows it (BAL-673, reference data only; `packages/db/package.json`).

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
3. Bind a custom CDN domain to the bucket. This is `NEXT_PUBLIC_CDN_URL`.
4. Add a Cloudflare WAF custom rule on that hostname that **blocks** every request whose path does
   not start with `/cdn-cgi/image/<params>/avatars/`. The expression shape is "hostname equals the
   CDN host and the URI path does not match `^/cdn-cgi/image/[^/]+/avatars/`". Confirm the exact
   syntax in the dashboard; it is not verified here.
5. Add a bucket CORS rule allowing `PUT` from the prod web origin only (presigned uploads,
   `apps/web/src/app/(dashboard)/expert/settings/_components/photo-upload.tsx`).

Verify:

- `balo-files` (the dev bucket) is untouched, and the new token cannot list it.
- A non-avatar key (for example a `proposals/` key) requested through the CDN host returns 403.
- An avatar renders through the CDN host.

The dev bucket likely has the same exposure today. That is out of scope here and flagged in the PR.
The long-term fix is a separate public avatar bucket, which is a code change and not this ticket.

### Step 4. WorkOS production environment

In WorkOS, create the production environment and configure Magic Auth, Google sign-in, identity
linking (ADR-1059) and the OAuth credentials per BAL-185. Set the redirect URI to
`${prod web origin}/api/auth/callback`, using the origin you chose in D2.

Verify: the production `WORKOS_CLIENT_ID` differs from dev's.

### Step 5. Mux production environment

In Mux, switch to (or create) the production environment. Create the access token
(`MUX_TOKEN_ID`, `MUX_TOKEN_SECRET`) and the signing key pair (`MUX_SIGNING_KEY_ID`,
`MUX_SIGNING_KEY_PRIVATE`).

Verify: the dashboard's environment switcher shows these keys under the production environment.

---

## Phase 2. App tier

**Gated:** start only after BAL-304, BAL-302 and BAL-303 merge and staging exists. Every step ends
with a verify line. Order matters: the API must be live at `api.balo.expert` before any vendor
webhook is registered against it.

### Step 1. Rename the Railway environment `production` to `dev`

It serves balo-dev, so the name is wrong today. Per the section on what production means, the
rename changes no code behaviour.

Verify:

- The dev API is healthy at its domain.
- If the generated domain changed, update every dev webhook that points at it: Daily
  (`pnpm --filter api exec dotenv -e <dev-env-file> -- tsx scripts/daily-webhook.ts sync --url <url> --apply`,
  dry run first without `--apply`; `sync` refuses while the subscription points at a different
  url, `apps/api/src/services/daily/webhook-subscription.ts`), Mux, Stripe test mode and Apiroc
  (webhook and redirect).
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

`railway.toml` is no longer read after 2026-12-01, so a new environment will not pick any of this
up by itself. Keep `TZ` and `NODE_ENV` inline in the start command, never as service variables.

Verify:

- The Railway settings screen matches every row above.
- The environment's variable list was empty before you added anything.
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

Also take the live publishable key. If the first deploy shows a missing-permission error from
Stripe, add only that permission.

**Daily.** Create the new prod Daily domain, paired with `balo-prod` (BAL-518); `balo2` stays with
balo-dev. Recording needs **no** domain setting: it is set per room when the room is created
(`apps/api/src/services/daily/rooms.ts`; `docs/ops/daily-domain-cutover.md`).

**Apiroc.** Create the production Apiroc app and allowlist `<prod web origin>/auth/apiroc/callback`
(D2). Add the API-host callback only if you later put `APP_URL` and the API on the same host.

**Ably.** Create a **new** Ably app for production. Never put production keys in the dev app. Web
key: the web app only mints subscribe tokens (`capability` is `['subscribe']` per channel,
`apps/web/src/lib/realtime/mint-subscribe-token.ts`) and also publishes server-side
(`apps/web/src/lib/realtime/`), so grant that key subscribe and publish on the channel namespaces
listed in `apps/web/src/lib/realtime/channels.ts` — one namespace wildcard each,
`{"conversation:*":["publish","subscribe"],"meeting:*":["publish","subscribe"],"typing:*":["publish","subscribe"],"notifications:*":["publish","subscribe"]}`,
never the bare `*`. API key: publish only,
`{"notifications:*":["publish"]}`.

**Brevo.** Production API key and SMTP login, a verified sender, and the organizer email.

**Airwallex.** Production credentials, allowlist per BAL-207.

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

Verify, in the Railway deploy logs:

- No throw at boot, and `/health` returns 200 on the Railway-generated domain.
- No boot error or warning for `DAILY_WEBHOOK_SECRET` or `OPS_NOTIFICATION_EMAIL`, SMTP, `MUX_TOKEN_ID`
  or `MUX_TOKEN_SECRET`.
- Expected until Step 7: boot reports `MUX_WEBHOOK_SECRET` missing, and `/webhooks/daily` answers 503
  if `DAILY_WEBHOOK_SECRET` is not yet set. Set `DAILY_WEBHOOK_SECRET` now (Step 3) so Daily is clean.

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

The last two ship dead unless they are enabled on the endpoint: the repo has no allow-list, so the
subscribed set is Stripe Dashboard configuration. Leave it disabled: this is the Bubble app's Stripe
account, so live Bubble charge events would otherwise reach Balo and raise the
"money charged but not credited" error (`dispatch.ts`). BAL-309 enables it at cutover.

**Daily.** With the three `DAILY_*` / `NEXT_PUBLIC_DAILY_DOMAIN` values already set in Step 5,
register the webhook against a file holding the production values:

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

Put the production values from the web table on balo-web's **Production** scope only. Preview and
Development keep dev values. For a variable that already exists with all scopes ticked, untick
Production on the existing entry, then add a **new** Production-only entry and mark it Sensitive.
Redeploy: `NEXT_PUBLIC_*` values are inlined at build.

Verify:

- Open each variable and read its environment list: no production value is on Preview or
  Development, and `E2E_TEST_SECRET` is absent from Production.
- Web sign-in completes on the D2 host.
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

---

## When PR #432 (BAL-625) merges

PR #432 moves Railway settings into `.railway/railway.ts`. This runbook does not depend on it. When it
merges:

- Reconcile the settings it manages with Phase 2 Step 2.
- Railway tokens bind to an environment id, so after the rename `RAILWAY_TOKEN` still targets the
  renamed `dev` environment, not the new production one (confirm in the dashboard; this is vendor
  behaviour and not verified here). Keep that token non-production. Apply production changes by hand,
  or behind a GitHub environment with a required reviewer. Never give a `pull_request` job a
  production-scoped token.
