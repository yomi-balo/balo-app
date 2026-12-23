import { instant } from '../instant';
import { UUID_PATTERN } from '../cli-usage';
import { exclusions, loadSource } from '../load-source';
import { CASE_TYPES, planCases, type CaseSource } from './plan';

interface CaseDeps {
  read: (id: string) => Promise<CaseSource>;
  excluded: typeof exclusions;
  out: (text: string) => void;
}
const defaults: CaseDeps = {
  read: (id) => loadSource(id, CASE_TYPES),
  excluded: exclusions,
  out: (s) => process.stdout.write(s + '\n'),
};

export async function runCasePlan(
  args: readonly string[],
  deps: CaseDeps = defaults
): Promise<number> {
  const arg = args.find((a) => a.startsWith('--run='));
  const clock = args.find((a) => a.startsWith('--as-of='));
  const asOf = clock === undefined ? undefined : instant(clock.slice('--as-of='.length));
  if (
    args.length !== (clock === undefined ? 1 : 2) ||
    asOf === null ||
    !arg ||
    !UUID_PATTERN.test(arg.slice(6))
  ) {
    deps.out('Usage: plan-cases --run=<uuid> [--as-of=<ISO instant with zone>] (dry run only)');
    return 2;
  }
  try {
    const { summary } = planCases(await deps.read(arg.slice(6)), await deps.excluded(), asOf);
    deps.out(JSON.stringify({ mode: 'dry_run', historicalWriter: false, ...summary }));
    return Object.keys(summary.issues).some((code) => code !== 'project_meeting_out_of_scope')
      ? 1
      : 0;
  } catch {
    deps.out('Case planning failed. Check landing guard, snapshot, manifest and account options.');
    return 1;
  }
}
