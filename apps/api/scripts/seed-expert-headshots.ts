/**
 * DEV ONLY — replace the placeholder portraits on balo-dev's seeded experts with professional,
 * LinkedIn-style headshots generated through Vercel AI Gateway, stored in R2 exactly like a real
 * upload. **MANUAL. NOT IN CI.** Never run by a deploy, a job or a test.
 *
 * The seeded experts carry a jsDelivr URL as `users.avatar_url`
 * (`https://cdn.jsdelivr.net/gh/faker-js/assets-person-portrait/{female|male}/512/{n}.jpg`); the
 * path segment is the gender the headshot follows. Each one gets a 1024×1024 image, converted to
 * WebP at the web upload's quality (0.85), PUT to `avatars/{userId}/{uuid}.webp` (the shared
 * `buildAvatarKey`, the same key the web upload flow mints) through apps/api's R2 client, and
 * `users.avatar_url` is set to that key. Anyone whose avatar is no longer a jsDelivr URL is not
 * selected, so a re-run picks up only what is left.
 *
 * It touches NOTHING else: not `searchable`/`bookable` (the avatar is part of the `profile`
 * checklist item, and one non-empty value for another changes no flag), no reconcile path, no
 * notification, no audit row.
 *
 * GUARDED TO balo-dev: it refuses to start unless `DATABASE_URL` targets Supabase project
 * `xlzontjpdlfndlmmwvgx` and `R2_BUCKET_NAME` is `balo-files`.
 *
 * ── MODES ───────────────────────────────────────────────────────────────────────────────
 *
 *   (none)             Dry run: lists who would be processed and the estimated cost. Generates
 *                      nothing, writes nothing.
 *   --sample N         Generates N (at least one man and one woman when N ≥ 2), uploads them and
 *                      prints their CDN URLs. Does NOT update the database; the objects stay in
 *                      the bucket unreferenced.
 *   --apply            Generates, uploads and updates `users.avatar_url` for everyone selected.
 *   --only <username>  Narrows any mode to one expert. An expert already moved to an R2 key has
 *                      no gender left in their avatar, so pass `--gender woman|man` too; with
 *                      --apply their previous R2 object is deleted after the swap, as the web
 *                      upload's confirm step does.
 *
 * Concurrency 3, one retry per image; a failure is reported and the run carries on. The exit code
 * is 1 when anything failed.
 *
 * ── HOW TO RUN ──────────────────────────────────────────────────────────────────────────
 *
 *   `DATABASE_URL` and the `R2_*` variables come from a git-ignored env file loaded with dotenv
 *   (`apps/api/.env.local` already targets balo-dev and `balo-files`). AI Gateway is reached with
 *   no API key: the AI SDK falls back to a Vercel OIDC token, which `@vercel/oidc` mints from the
 *   logged-in Vercel CLI (`vercel login`) and the repo root's `.vercel/project.json`
 *   (`vercel link`). Set `NEXT_PUBLIC_CDN_URL` to have `--sample` print viewable URLs.
 *
 *   pnpm --filter api exec dotenv -e .env.local -- tsx scripts/seed-expert-headshots.ts
 *   pnpm --filter api exec dotenv -e .env.local -- tsx scripts/seed-expert-headshots.ts --sample 3
 *   pnpm --filter api exec dotenv -e .env.local -- tsx scripts/seed-expert-headshots.ts --apply
 *
 * ── ⚠ THIS FILE IS OUTSIDE THE APP'S TYPECHECK AND LINT SCOPE ───────────────────────────
 *
 * `scripts/` is covered by neither `pnpm typecheck` nor lint. Verify by hand after editing, from
 * the repo root:
 *
 *   npx tsc --noEmit --target ES2022 --module ESNext --moduleResolution bundler \
 *     --strict --noUncheckedIndexedAccess --skipLibCheck --esModuleInterop --types node \
 *     apps/api/scripts/seed-expert-headshots.ts
 */
import { createHash } from 'node:crypto';
import { parseArgs } from 'node:util';
import { DeleteObjectCommand, PutObjectCommand } from '@aws-sdk/client-s3';
import { gateway, generateImage } from 'ai';
import sharp from 'sharp';
import { db, expertsRepository, usersRepository } from '@balo/db';
import { mapWithConcurrency } from '@balo/shared/async';
import { AVATAR_KEY_PREFIX, buildAvatarKey } from '@balo/shared/avatars';
import { r2Client, R2_BUCKET } from '../src/lib/storage/r2.js';
import {
  describeDatabaseHost,
  supabaseProjectRef,
} from '../src/services/meetings/venue-reprovision.js';

const DEV_PROJECT_REF = 'xlzontjpdlfndlmmwvgx';
const DEV_BUCKET = 'balo-files';
const PLACEHOLDER_PREFIX = 'https://cdn.jsdelivr.net/gh/faker-js/assets-person-portrait/';

const MODEL_ID = 'openai/gpt-image-2';
const IMAGE_SIZE = '1024x1024';
const IMAGE_QUALITY = 'medium';
/** The web upload compresses to WebP at 0.85 (`photo-upload.tsx`). */
const WEBP_QUALITY = 85;
const CONCURRENCY = 3;
const ATTEMPTS = 2;
const GENERATION_TIMEOUT_MS = 180_000;

const GATEWAY_MODELS_URL = 'https://ai-gateway.vercel.sh/v1/models';
/**
 * Token-priced image models report no per-image price, so the dry-run estimate assumes this
 * usage per image: what `gpt-image-2` actually reported for this prompt at medium quality,
 * 1024×1024, on the first sample run (2026-12-14). The sample and apply runs print the real token
 * usage the Gateway returns.
 */
const ESTIMATED_INPUT_TOKENS = 200;
const ESTIMATED_OUTPUT_TOKENS = 1756;

type Gender = 'woman' | 'man';

interface Candidate {
  userId: string;
  username: string;
  firstName: string;
  previousAvatar: string | null;
  gender: Gender;
}

interface Outcome {
  candidate: Candidate;
  key?: string;
  inputTokens?: number;
  outputTokens?: number;
  error?: string;
}

// ── Prompt ──────────────────────────────────────────────────────────────────────────────

/**
 * First names that clearly suggest a heritage; the appearance follows it loosely. Everyone else
 * is left unspecified: no quota, no forced spread.
 */
const HERITAGE_BY_FIRST_NAME: Readonly<Record<string, string>> = {
  arjun: 'South Asian',
  gustavo: 'Latin American',
  eriberto: 'Latin American',
  geovanny: 'Latin American',
  juanita: 'Latin American',
  alessandro: 'Italian',
  paolo: 'Italian',
};

const ATTIRE: Readonly<Record<Gender, readonly string[]>> = {
  woman: [
    'a tailored navy blazer over a plain white blouse',
    'a charcoal blazer over a soft cream blouse',
    'an open-collar light-blue shirt',
    'a fine-knit crew-neck sweater in a muted tone',
    'a light-grey blazer over a simple dark top',
  ],
  man: [
    'a navy blazer over a crisp white shirt, no tie',
    'a charcoal blazer over a light-blue shirt, no tie',
    'an open-collar white shirt',
    'a fine-knit quarter-zip sweater over a collared shirt',
    'a light-grey blazer over a dark open-collar shirt',
  ],
};

/**
 * Where the photo was taken, each with the light that setting really has. Varied so the grid
 * reads as sixty real people photographed in sixty places, not one studio session; the framing
 * stays the same for all of them.
 */
const SETTINGS: readonly string[] = [
  'in front of a plain light-grey seamless studio backdrop, lit by a soft key light with gentle fill',
  'in a modern open-plan office, the desks, glass and warm wood behind them softly out of focus, lit by daylight from large windows',
  'in a meeting room beside a large window, soft natural window light falling from one side',
  'against a warm off-white textured wall, in soft indirect daylight',
  'outdoors on a city street, the buildings behind them blurred, in soft overcast light',
  'outdoors in a leafy courtyard, the greenery behind them blurred, in open shade',
  'in a co-working space, the background a warm, blurred mix of plants, shelves and pendant lights',
  'in front of a dark charcoal studio backdrop, lit by a single soft key light',
];

/** A stable number per user, so a re-run of the same expert asks for the same person. */
function seedFor(userId: string): number {
  return createHash('sha256').update(userId).digest().readUInt32BE(0);
}

function heritageFor(firstName: string): string | undefined {
  return HERITAGE_BY_FIRST_NAME[firstName.trim().toLowerCase()];
}

function buildPrompt(candidate: Candidate): string {
  const seed = seedFor(candidate.userId);
  const age = 30 + (seed % 26);
  const options = ATTIRE[candidate.gender];
  const attire = options[(seed >>> 8) % options.length] ?? options[0];
  const heritage = heritageFor(candidate.firstName);
  const person =
    heritage === undefined
      ? `a ${age}-year-old ${candidate.gender}`
      : `a ${age}-year-old ${candidate.gender} of ${heritage} heritage`;

  const setting = SETTINGS[(seed >>> 16) % SETTINGS.length] ?? SETTINGS[0];

  return [
    'A real photograph: a professional LinkedIn headshot of a management and technology consultant.',
    `The subject is ${person}, wearing ${attire}; understated and nothing flashy.`,
    'Head and shoulders, at eye level, centred in the frame, looking at the camera with a natural, relaxed, confident expression.',
    `Photographed ${setting}.`,
    'Shot by a professional photographer on a full-frame camera with an 85mm lens at f/2.8: shallow depth of field, the background softly out of focus, sharp focus on the eyes.',
    'True-to-life skin with visible pores, fine lines and natural asymmetry for their age; natural hair with a few flyaways; realistic fabric texture.',
    'Not airbrushed, not retouched, no plastic, CGI or illustrated look.',
    'No text, no watermark, no logos, no props.',
  ].join(' ');
}

// ── Pricing ─────────────────────────────────────────────────────────────────────────────

interface ImagePrice {
  perImageUsd: number;
  basis: string;
  inputPerToken?: number;
  outputPerToken?: number;
}

function toNumber(value: unknown): number | undefined {
  if (typeof value !== 'string' && typeof value !== 'number') return undefined;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function sizedPrice(pricing: Record<string, unknown>): number | undefined {
  const tiers = pricing.image_dimension_quality_pricing;
  if (!Array.isArray(tiers)) return undefined;
  const tier = tiers.find(
    (entry: unknown) => isRecord(entry) && entry.size === IMAGE_SIZE && entry.quality === undefined
  );
  return isRecord(tier) ? toNumber(tier.cost) : undefined;
}

/** The chosen model's price from the Gateway's public model catalogue. */
async function fetchImagePrice(): Promise<ImagePrice> {
  const response = await fetch(GATEWAY_MODELS_URL);
  if (!response.ok) {
    throw new Error(`AI Gateway model catalogue returned ${response.status}`);
  }
  const body: unknown = await response.json();
  const models = isRecord(body) && Array.isArray(body.data) ? body.data : [];
  const model: unknown = models.find((entry: unknown) => isRecord(entry) && entry.id === MODEL_ID);
  if (!isRecord(model) || !isRecord(model.pricing)) {
    throw new Error(`${MODEL_ID} is not in the AI Gateway catalogue`);
  }
  const { pricing } = model;

  const sized = sizedPrice(pricing);
  if (sized !== undefined) return { perImageUsd: sized, basis: `flat, ${IMAGE_SIZE}` };
  const flat = toNumber(pricing.image);
  if (flat !== undefined) return { perImageUsd: flat, basis: 'flat per image' };

  const inputPerToken = toNumber(pricing.input);
  const outputPerToken = toNumber(pricing.output);
  if (inputPerToken === undefined || outputPerToken === undefined) {
    throw new Error(`${MODEL_ID} has no image or token price in the AI Gateway catalogue`);
  }
  return {
    perImageUsd: inputPerToken * ESTIMATED_INPUT_TOKENS + outputPerToken * ESTIMATED_OUTPUT_TOKENS,
    basis:
      `token-priced: $${(inputPerToken * 1e6).toFixed(2)}/M input, ` +
      `$${(outputPerToken * 1e6).toFixed(2)}/M output; estimate assumes ` +
      `~${ESTIMATED_INPUT_TOKENS} input + ${ESTIMATED_OUTPUT_TOKENS} output tokens per image`,
    inputPerToken,
    outputPerToken,
  };
}

function usd(amount: number): string {
  return `$${amount.toFixed(amount < 1 ? 4 : 2)}`;
}

// ── Selection ───────────────────────────────────────────────────────────────────────────

function genderFromPlaceholder(avatarUrl: string | null): Gender | undefined {
  if (avatarUrl === null || !avatarUrl.startsWith(PLACEHOLDER_PREFIX)) return undefined;
  const segment = avatarUrl.slice(PLACEHOLDER_PREFIX.length).split('/')[0];
  if (segment === 'female') return 'woman';
  if (segment === 'male') return 'man';
  return undefined;
}

function parseGenderFlag(value: string | undefined): Gender | undefined {
  if (value === undefined) return undefined;
  if (value === 'woman' || value === 'man') return value;
  throw new Error(`--gender must be "woman" or "man", not "${value}"`);
}

interface Selection {
  candidates: Candidate[];
  rejected: string[];
}

async function selectCandidates(
  only: string | undefined,
  genderFlag: Gender | undefined
): Promise<Selection> {
  const rows = await expertsRepository.listExpertAvatars(
    only === undefined ? { avatarUrlPrefix: PLACEHOLDER_PREFIX } : { username: only }
  );
  if (only !== undefined && rows.length === 0) {
    throw new Error(`No live expert has the username "${only}"`);
  }

  const candidates: Candidate[] = [];
  const rejected: string[] = [];
  for (const row of rows) {
    const label = row.username ?? row.userId;
    const gender = genderFromPlaceholder(row.avatarUrl) ?? genderFlag;
    if (gender === undefined) {
      rejected.push(
        only === undefined
          ? `${label}: no female/male segment in ${row.avatarUrl ?? '(null)'}`
          : `${label}: their avatar no longer says a gender; pass --gender woman|man`
      );
      continue;
    }
    candidates.push({
      userId: row.userId,
      username: label,
      firstName: row.firstName ?? '',
      previousAvatar: row.avatarUrl,
      gender,
    });
  }
  return { candidates, rejected };
}

/** N candidates, the first two a woman and a man when both exist. */
function pickSample(candidates: readonly Candidate[], size: number): Candidate[] {
  const firstWoman = candidates.find((candidate) => candidate.gender === 'woman');
  const firstMan = candidates.find((candidate) => candidate.gender === 'man');
  const leading = [firstWoman, firstMan].filter(
    (candidate): candidate is Candidate => candidate !== undefined
  );
  const rest = candidates.filter((candidate) => !leading.includes(candidate));
  return [...leading, ...rest].slice(0, size);
}

// ── Generate, upload, persist ───────────────────────────────────────────────────────────

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

interface GeneratedHeadshot {
  bytes: Uint8Array;
  inputTokens?: number;
  outputTokens?: number;
}

async function generateHeadshot(candidate: Candidate): Promise<GeneratedHeadshot> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= ATTEMPTS; attempt += 1) {
    try {
      const result = await generateImage({
        model: gateway.image(MODEL_ID),
        prompt: buildPrompt(candidate),
        size: IMAGE_SIZE,
        providerOptions: { openai: { quality: IMAGE_QUALITY } },
        maxRetries: 0,
        abortSignal: AbortSignal.timeout(GENERATION_TIMEOUT_MS),
      });
      return {
        bytes: result.image.uint8Array,
        inputTokens: result.usage.inputTokens,
        outputTokens: result.usage.outputTokens,
      };
    } catch (error) {
      lastError = error;
      if (attempt < ATTEMPTS) {
        console.warn(
          `  ${candidate.username}: attempt ${attempt} failed, retrying (${errorMessage(error)})`
        );
      }
    }
  }
  throw lastError;
}

async function uploadHeadshot(userId: string, image: Uint8Array): Promise<string> {
  const webp = await sharp(image).webp({ quality: WEBP_QUALITY }).toBuffer();
  const key = buildAvatarKey(userId);
  await r2Client.send(
    new PutObjectCommand({ Bucket: R2_BUCKET, Key: key, Body: webp, ContentType: 'image/webp' })
  );
  return key;
}

/**
 * The web confirm step deletes the replaced avatar only when it is an R2 key. A seeded expert's
 * previous value is a jsDelivr URL, so this deletes nothing on the bulk run; it matters only for
 * an `--only` regeneration of an expert already moved to R2.
 */
async function deletePreviousObject(candidate: Candidate): Promise<void> {
  const previous = candidate.previousAvatar;
  if (previous === null || !previous.startsWith(`${AVATAR_KEY_PREFIX}${candidate.userId}/`)) return;
  try {
    await r2Client.send(new DeleteObjectCommand({ Bucket: R2_BUCKET, Key: previous }));
  } catch (error) {
    console.warn(
      `  ${candidate.username}: could not delete old object ${previous} (${errorMessage(error)})`
    );
  }
}

async function processOne(candidate: Candidate, persist: boolean): Promise<Outcome> {
  try {
    const headshot = await generateHeadshot(candidate);
    const key = await uploadHeadshot(candidate.userId, headshot.bytes);
    if (persist) {
      await usersRepository.update(candidate.userId, { avatarUrl: key });
      await deletePreviousObject(candidate);
    }
    console.log(`  ok      ${candidate.username}  ${key}`);
    return {
      candidate,
      key,
      inputTokens: headshot.inputTokens,
      outputTokens: headshot.outputTokens,
    };
  } catch (error) {
    const message = errorMessage(error);
    console.log(`  FAILED  ${candidate.username}  ${message}`);
    return { candidate, error: message };
  }
}

// ── Reporting ───────────────────────────────────────────────────────────────────────────

function describeCandidate(candidate: Candidate): string {
  const heritage = heritageFor(candidate.firstName);
  const name = candidate.firstName.length > 0 ? candidate.firstName : '(no first name)';
  return `${candidate.username.padEnd(28)} ${name.padEnd(14)} ${candidate.gender.padEnd(6)}${
    heritage === undefined ? '' : `  heritage: ${heritage}`
  }`;
}

function cdnUrl(key: string): string | undefined {
  const base = process.env.NEXT_PUBLIC_CDN_URL;
  return base === undefined || base.length === 0 ? undefined : `${base}/${key}`;
}

function printActualCost(outcomes: readonly Outcome[], price: ImagePrice): void {
  const succeeded = outcomes.filter((outcome) => outcome.key !== undefined);
  if (succeeded.length === 0) return;
  const input = succeeded.reduce((sum, outcome) => sum + (outcome.inputTokens ?? 0), 0);
  const output = succeeded.reduce((sum, outcome) => sum + (outcome.outputTokens ?? 0), 0);
  if (price.inputPerToken === undefined || price.outputPerToken === undefined) {
    console.log(`Cost: ${usd(price.perImageUsd * succeeded.length)} (${succeeded.length} images)`);
    return;
  }
  const cost = input * price.inputPerToken + output * price.outputPerToken;
  console.log(
    `Usage: ${input} input + ${output} output tokens over ${succeeded.length} image(s) ` +
      `(~${Math.round(output / succeeded.length)} output/image). Cost ≈ ${usd(cost)}`
  );
}

// ── Guards and main ─────────────────────────────────────────────────────────────────────

function assertDevTargets(databaseUrl: string): void {
  let ref: string | null = null;
  try {
    ref = supabaseProjectRef(new URL(databaseUrl));
  } catch {
    ref = null;
  }
  if (ref !== DEV_PROJECT_REF) {
    throw new Error(
      `Refusing to run: DATABASE_URL must target balo-dev (${DEV_PROJECT_REF}), not ${ref ?? 'an unrecognised database'}`
    );
  }
  if (R2_BUCKET !== DEV_BUCKET) {
    throw new Error(
      `Refusing to run: R2_BUCKET_NAME must be "${DEV_BUCKET}", not "${R2_BUCKET || '(unset)'}"`
    );
  }
}

/**
 * drizzle's postgres-js driver exposes its client as `$client`; the `Database` type omits it.
 * postgres-js's client is the tagged-template FUNCTION `sql`, carrying `end` as a property, so
 * an object-only check never matches and the open pool keeps the process alive.
 */
function hasClosableClient(value: unknown): value is { $client: { end: () => Promise<void> } } {
  if (typeof value !== 'object' || value === null || !('$client' in value)) return false;
  const client = value.$client;
  return (
    (typeof client === 'function' || typeof client === 'object') &&
    client !== null &&
    'end' in client
  );
}

async function closeDb(): Promise<void> {
  if (hasClosableClient(db)) {
    await db.$client.end();
  }
}

interface Options {
  apply: boolean;
  sample: number | undefined;
  only: string | undefined;
  gender: Gender | undefined;
}

function parseOptions(): Options {
  const { values } = parseArgs({
    options: {
      apply: { type: 'boolean', default: false },
      sample: { type: 'string' },
      only: { type: 'string' },
      gender: { type: 'string' },
    },
  });
  const sample = values.sample === undefined ? undefined : Number(values.sample);
  if (sample !== undefined && (!Number.isInteger(sample) || sample < 1)) {
    throw new Error(`--sample takes a positive whole number, not "${values.sample}"`);
  }
  const apply = values.apply === true;
  if (apply && sample !== undefined) {
    throw new Error('--sample never writes the database; drop --apply or --sample');
  }
  return { apply, sample, only: values.only, gender: parseGenderFlag(values.gender) };
}

async function main(): Promise<void> {
  const options = parseOptions();

  const databaseUrl = process.env.DATABASE_URL;
  if (databaseUrl === undefined || databaseUrl.length === 0) {
    throw new Error('DATABASE_URL is not set');
  }
  assertDevTargets(databaseUrl);

  try {
    console.log(`Database host: ${describeDatabaseHost(databaseUrl)}`);
    console.log(`R2 bucket:     ${R2_BUCKET}`);

    const price = await fetchImagePrice();
    console.log(`Model:         ${MODEL_ID} (${IMAGE_SIZE}, ${IMAGE_QUALITY} quality)`);
    console.log(`Price:         ~${usd(price.perImageUsd)} per image (${price.basis})`);

    const { candidates, rejected } = await selectCandidates(options.only, options.gender);
    const batch =
      options.sample === undefined ? candidates : pickSample(candidates, options.sample);
    console.log(
      `\nSelected ${candidates.length} expert(s) with a placeholder avatar` +
        (options.only === undefined ? '' : ` (--only ${options.only})`) +
        `; this run processes ${batch.length}. Estimated total: ${usd(price.perImageUsd * batch.length)}\n`
    );
    for (const candidate of batch) console.log(`  ${describeCandidate(candidate)}`);
    for (const reason of rejected) console.log(`  SKIPPED ${reason}`);

    if (!options.apply && options.sample === undefined) {
      console.log('\nDry run. Nothing generated, nothing written.');
      console.log('Re-run with --sample N to preview, or --apply to replace everyone listed.');
      if (rejected.length > 0) process.exitCode = 1;
      return;
    }

    console.log(`\nGenerating ${batch.length} headshot(s), ${CONCURRENCY} at a time…`);
    const outcomes = await mapWithConcurrency(batch, CONCURRENCY, (candidate) =>
      processOne(candidate, options.apply)
    );

    const failed = outcomes.filter((outcome) => outcome.error !== undefined);
    console.log(`\n${outcomes.length - failed.length} succeeded, ${failed.length} failed.`);
    printActualCost(outcomes, price);

    if (options.sample !== undefined) {
      console.log('\nSample URLs (the database was NOT updated):');
      for (const outcome of outcomes) {
        if (outcome.key === undefined) continue;
        console.log(`  ${outcome.candidate.username}: ${cdnUrl(outcome.key) ?? outcome.key}`);
      }
      if (process.env.NEXT_PUBLIC_CDN_URL === undefined) {
        console.log('  (set NEXT_PUBLIC_CDN_URL to print full URLs instead of keys)');
      }
    }
    for (const outcome of failed) {
      console.error(`  FAILED ${outcome.candidate.username}: ${outcome.error ?? ''}`);
    }
    if (failed.length > 0 || rejected.length > 0) {
      process.exitCode = 1;
    }
  } finally {
    await closeDb();
  }
}

main().catch((error: unknown) => {
  console.error(errorMessage(error));
  process.exitCode = 1;
});
