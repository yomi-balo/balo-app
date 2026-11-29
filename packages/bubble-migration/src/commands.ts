import { fetchMeta } from './client';
import { checkDrift, formatDriftReport, hasDrift } from './drift';
import { readMetaFile, readSnapshot, writeSnapshot, type BubbleMeta } from './meta';

export interface CommandDeps {
  fetchMeta(): Promise<BubbleMeta>;
  readSnapshot(): Promise<BubbleMeta>;
  writeSnapshot(meta: BubbleMeta): Promise<void>;
  readLive(path: string): Promise<BubbleMeta>;
  out(text: string): void;
  err(text: string): void;
}

const USAGE = 'Usage: cli <snapshot | check-drift [--live=<path>]>\n';
const LIVE_FLAG = '--live=';

async function runSnapshot(deps: CommandDeps): Promise<number> {
  const meta = await deps.fetchMeta();
  await deps.writeSnapshot(meta);
  const types = Object.values(meta.types);
  const fields = types.reduce((sum, t) => sum + t.fields.length, 0);
  deps.out(`wrote ${types.length} types / ${fields} fields to schema/bubble-meta.snapshot.json\n`);
  return 0;
}

async function runCheckDrift(args: readonly string[], deps: CommandDeps): Promise<number> {
  const livePath = args.find((a) => a.startsWith(LIVE_FLAG))?.slice(LIVE_FLAG.length);
  const live = livePath ? await deps.readLive(livePath) : await deps.fetchMeta();
  const results = checkDrift(live, await deps.readSnapshot());
  const report = formatDriftReport(results);
  if (hasDrift(results)) {
    deps.err(report);
    return 1;
  }
  deps.out(report);
  return 0;
}

export async function runCommand(argv: readonly string[], deps: CommandDeps): Promise<number> {
  const [command, ...args] = argv.filter((a) => a !== '--');
  try {
    if (command === 'snapshot') return await runSnapshot(deps);
    if (command === 'check-drift') return await runCheckDrift(args, deps);
    deps.err(USAGE);
    return 2;
  } catch (error) {
    deps.err(`${error instanceof Error ? error.message : String(error)}\n`);
    return 1;
  }
}

export function defaultDeps(): CommandDeps {
  return {
    fetchMeta: () => fetchMeta(),
    readSnapshot: () => readSnapshot(),
    writeSnapshot: (meta) => writeSnapshot(meta),
    readLive: (path) => readMetaFile(path),
    out: (text) => {
      process.stdout.write(text);
    },
    err: (text) => {
      process.stderr.write(text);
    },
  };
}
