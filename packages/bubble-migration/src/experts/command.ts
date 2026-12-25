import { UUID_PATTERN } from '../cli-usage';
import { assertApplyTarget } from '../landing-guard';
import { exclusions, loadSource } from '../load-source';
import { planExperts, TYPES, type RateUnit, type Source } from './plan';

async function openTarget() {
  const { bubbleMigrationExpertsRepository: target, closeDb } = await import('@balo/db');
  return { target, closeDb };
}

export interface ExpertDeps {
  read: (id: string) => Promise<Source>;
  excluded: typeof exclusions;
  open: typeof openTarget;
  out: (message: string) => void;
  env: NodeJS.ProcessEnv;
}

function parse(
  args: readonly string[]
): { id: string; unit?: RateUnit; target?: string } | undefined {
  const [run, unit, apply, target, ...extra] = args;
  if (!run?.startsWith('--run=') || !UUID_PATTERN.test(run.slice(6)) || extra.length) return;
  const id = run.slice(6);
  if (!unit) return args.length === 1 ? { id } : undefined;
  if (unit !== '--rate-unit=aud') return;
  const rate = 'aud';
  if (args.length === 2) return { id, unit: rate };
  if (apply === '--apply' && target && /^--target-ref=[a-z0-9]+$/.test(target))
    return { id, unit: rate, target: target.slice(13) };
}

const defaults: ExpertDeps = {
  read: (id) => loadSource(id, TYPES),
  excluded: exclusions,
  open: openTarget,
  out: (s) => process.stdout.write(s + '\n'),
  env: process.env,
};

export async function runExperts(
  args: readonly string[],
  deps: ExpertDeps = defaults
): Promise<number> {
  const flags = parse(args);
  if (!flags) {
    deps.out('Usage: load-experts --run=<uuid> [--rate-unit=aud [--apply --target-ref=<ref>]]');
    return 2;
  }
  try {
    const actor = flags.target ? deps.env.MIGRATION_ACTOR_USER_ID : undefined;
    if (flags.target) {
      if (!actor || !UUID_PATTERN.test(actor)) throw new Error('migration_actor_required');
      assertApplyTarget(flags.target, deps.env.DATABASE_URL);
      if (deps.env.LOG_LEVEL !== 'info') throw new Error('unsafe_logging');
    }
    const plan = planExperts(await deps.read(flags.id), await deps.excluded(), flags.unit);
    const { read, ready, blocked, skipped, issues } = plan;
    deps.out(
      JSON.stringify({
        mode: flags.target ? 'apply' : 'dry_run',
        rateUnit: flags.unit ? 'base_aud_per_minute' : 'unconfirmed',
        read,
        planned: ready.length,
        blocked,
        skipped,
        previewCompetencies: plan.previewCompetencies,
        competencies: ready.reduce((n, row) => n + row.taxonomy.competencies.length, 0),
        certifications: ready.reduce((n, row) => n + row.taxonomy.certificationSlugs.length, 0),
        languages: ready.reduce((n, row) => n + row.taxonomy.languages.length, 0),
        industries: ready.reduce((n, row) => n + row.taxonomy.industrySlugs.length, 0),
        workHistory: ready.reduce((n, row) => n + row.history.length, 0),
        weekly: ready.reduce((n, row) => n + row.slots.length, 0),
        phones: ready.filter((row) => row.phone !== null).length,
        searchable: ready.length,
        bookable: 0,
        issues: Object.fromEntries(issues),
      })
    );
    // A broken source graph must be reviewed before opening a target.
    if (
      blocked ||
      issues.has('orphan_weekly_reference') ||
      issues.has('orphan_product') ||
      issues.has('orphan_language')
    )
      return 1;
    if (!flags.target || !actor || !ready.length) return 0;
    const { target, closeDb } = await deps.open();
    const outcomes = new Map<string, number>();
    try {
      for (const row of ready) {
        const result = await target.loadOne(row, actor);
        outcomes.set(result, (outcomes.get(result) ?? 0) + 1);
      }
    } finally {
      await closeDb();
    }
    deps.out(JSON.stringify({ outcomes: Object.fromEntries(outcomes) }));
    return outcomes.get('reconciled') === ready.length ? 0 : 1;
  } catch {
    // Driver errors and account option failures can contain untrusted source values.
    deps.out(
      'Expert load refused or failed. Check environment, snapshot, manifest, account options and target prerequisites.'
    );
    return 1;
  }
}
