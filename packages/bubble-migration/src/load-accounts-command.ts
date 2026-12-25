import {
  allExceptions,
  formatAccountsSummary,
  hasFailures,
  renderExceptionsCsv,
} from './accounts/account-report';
import type { ApplyResult } from './accounts/account-report';
import { applyAccountPlan } from './accounts/apply-accounts';
import { COMPANY_TYPE_KEY, USER_TYPE_KEY } from './accounts/captions';
import { parseExcludedEmails } from './accounts/exclusions';
import { planAccounts } from './accounts/plan-accounts';
import type { AccountPlan } from './accounts/types';
import { USAGE, UUID_PATTERN } from './cli-usage';
import type { CommandDeps } from './commands';
import { ExtractError, safeErrorText, type LandedRecord } from './contract';
import {
  assertApplyTarget,
  assertLandingTarget,
  assertWorkosKeyEnvironment,
  type WorkosEnvironment,
} from './landing-guard';

const RUN_FLAG = '--run=';
const TARGET_REF_FLAG = '--target-ref=';
const WORKOS_ENV_FLAG = '--workos-env=';
const APPLY_FLAG = '--apply';

interface ApplyArgs {
  targetRef: string;
  workosEnv: WorkosEnvironment;
}

interface LoadAccountsArgs {
  runId: string;
  /** Present only with `--apply`. */
  apply: ApplyArgs | undefined;
}

function isWorkosEnvironment(value: string | undefined): value is WorkosEnvironment {
  return value === 'live' || value === 'test';
}

function flagValue(args: readonly string[], flag: string): string[] {
  return args.filter((a) => a.startsWith(flag)).map((a) => a.slice(flag.length));
}

/**
 * Undefined for anything but `--run=<uuid>` plus, together or not at all,
 * `--apply --target-ref=<ref> --workos-env=live|test`.
 */
function parseArgs(args: readonly string[]): LoadAccountsArgs | undefined {
  const runs = flagValue(args, RUN_FLAG);
  const refs = flagValue(args, TARGET_REF_FLAG);
  const envs = flagValue(args, WORKOS_ENV_FLAG);
  const applies = args.filter((a) => a === APPLY_FLAG);
  const known = runs.length + refs.length + envs.length + applies.length;
  const [runId] = runs;
  if (known !== args.length || runs.length !== 1 || applies.length > 1) return undefined;
  if (refs.length > 1 || envs.length > 1) return undefined;
  if (runId === undefined || !UUID_PATTERN.test(runId)) return undefined;
  const [ref] = refs;
  const [workosEnv] = envs;
  if (applies.length === 0) {
    return refs.length === 0 && envs.length === 0 ? { runId, apply: undefined } : undefined;
  }
  if (ref === undefined || ref.trim() === '' || !isWorkosEnvironment(workosEnv)) return undefined;
  return { runId, apply: { targetRef: ref, workosEnv } };
}

export async function readComplete(
  store: ReturnType<CommandDeps['openLandingStore']>,
  runId: string,
  typeKey: string
): Promise<LandedRecord[]> {
  if ((await store.getTypeEntry(runId, typeKey))?.status !== 'complete') {
    throw new ExtractError(`landing run ${runId} has no complete ${typeKey} extract`);
  }
  return store.readRecords(runId, typeKey);
}

async function buildPlan(
  runId: string,
  landingUrl: string,
  deps: CommandDeps
): Promise<AccountPlan> {
  const store = deps.openLandingStore(landingUrl);
  try {
    await store.assertNotAppDatabase();
    const users = await readComplete(store, runId, USER_TYPE_KEY);
    const companies = await readComplete(store, runId, COMPANY_TYPE_KEY);
    return planAccounts({
      users,
      companies,
      excludedEmails: parseExcludedEmails(await deps.readExcludedEmails()),
    });
  } finally {
    await store.close();
  }
}

async function apply(plan: AccountPlan, apiKey: string, deps: CommandDeps): Promise<ApplyResult> {
  const handle = await deps.openAccountTarget();
  try {
    const workos = await deps.createWorkosUsers(apiKey);
    return await applyAccountPlan(plan, handle.target, workos);
  } finally {
    await handle.close();
  }
}

function requireWorkosKey(deps: CommandDeps): string {
  const key = deps.env('WORKOS_API_KEY');
  if (key === undefined || key === '') {
    throw new ExtractError('WORKOS_API_KEY is required to apply');
  }
  return key;
}

async function writeReport(
  plan: AccountPlan,
  applied: ApplyResult | undefined,
  deps: CommandDeps
): Promise<void> {
  const dirName = `load-accounts-${deps.now().toISOString().replaceAll(':', '-')}`;
  const dir = await deps.writeReportFiles(dirName, [
    { name: 'exceptions.csv', content: renderExceptionsCsv(allExceptions(plan, applied)) },
  ]);
  deps.out(formatAccountsSummary(plan, applied, dir));
}

async function run(parsed: LoadAccountsArgs, deps: CommandDeps): Promise<number> {
  const landingUrl = assertLandingTarget(
    deps.env('MIGRATION_LANDING_DATABASE_URL'),
    deps.env('DATABASE_URL')
  );
  // The apply guards come before anything is read or opened, so a refused apply touches nothing.
  const apiKey = parsed.apply === undefined ? undefined : requireApplyInputs(parsed.apply, deps);
  const plan = await buildPlan(parsed.runId, landingUrl, deps);
  const applied = apiKey === undefined ? undefined : await apply(plan, apiKey, deps);
  await writeReport(plan, applied, deps);
  return applied !== undefined && hasFailures(applied) ? 1 : 0;
}

function requireApplyInputs(apply: ApplyArgs, deps: CommandDeps): string {
  assertApplyTarget(apply.targetRef, deps.env('DATABASE_URL'));
  const key = requireWorkosKey(deps);
  assertWorkosKeyEnvironment(key, apply.workosEnv);
  return key;
}

/**
 * Plans the account load from one landing run. Without `--apply` it writes only the report and
 * never touches the target database or WorkOS. With `--apply --target-ref=<ref>
 * --workos-env=live|test` it writes WorkOS users and the product rows, once the key is proven to
 * belong to the WorkOS environment named. It prints counts only; every error goes through
 * `safeErrorText`, because a WorkOS message can echo an email.
 */
export async function runLoadAccounts(args: readonly string[], deps: CommandDeps): Promise<number> {
  const parsed = parseArgs(args);
  if (parsed === undefined) {
    deps.err(USAGE);
    return 2;
  }
  try {
    return await run(parsed, deps);
  } catch (error) {
    deps.err(`${safeErrorText(error)}\n`);
    return 1;
  }
}
