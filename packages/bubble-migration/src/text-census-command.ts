import { mapWithConcurrency } from '@balo/shared/async';
import { UUID_PATTERN, USAGE } from './cli-usage';
import type { CommandDeps } from './commands';
import { safeErrorText } from './contract';
import { assertLandingTarget } from './landing-guard';
import { censusField, censusTermRows, formatCensusReport, type FieldCensus } from './text-census';
import { resolveTextFields, TEXT_FIELDS, type TextFieldEntry } from './text-fields';

const RUN_FLAG = '--run=';

async function censusEntry(
  runId: string,
  entry: TextFieldEntry,
  store: ReturnType<CommandDeps['openLandingStore']>
): Promise<FieldCensus> {
  const { output } = entry;
  if (output.kind === 'clauses' && output.mode === 'row') {
    const rows = await store.readTermRows(runId, entry.typeKey, {
      content: entry.caption,
      locked: output.lockedCaption,
      project: output.projectCaption,
    });
    return censusTermRows(entry, rows);
  }
  const values = await store.readCaptionValues(runId, entry.typeKey, entry.caption);
  return censusField(
    entry,
    values.map((v) => v.value)
  );
}

async function runCensus(runId: string, deps: CommandDeps): Promise<number> {
  resolveTextFields(await deps.readSnapshot());
  const landingUrl = assertLandingTarget(
    deps.env('MIGRATION_LANDING_DATABASE_URL'),
    deps.env('DATABASE_URL')
  );
  const store = deps.openLandingStore(landingUrl);
  try {
    await store.assertNotAppDatabase();
    const typeKeys = [...new Set(TEXT_FIELDS.map((entry) => entry.typeKey))];
    // One type at a time keeps peak memory to a single field's rows.
    const perType = await mapWithConcurrency(typeKeys, 1, async (typeKey) => {
      const complete = (await store.getTypeEntry(runId, typeKey))?.status === 'complete';
      if (!complete) return { typeKey, fields: undefined };
      const entries = TEXT_FIELDS.filter((e) => e.typeKey === typeKey);
      return {
        typeKey,
        // Serial for the same reason: each field's rows are read, aggregated and released in turn.
        fields: await mapWithConcurrency(entries, 1, (e) => censusEntry(runId, e, store)),
      };
    });
    const skipped = perType.filter((t) => t.fields === undefined).map((t) => t.typeKey);
    const fields: FieldCensus[] = perType.flatMap((t) => t.fields ?? []);
    deps.out(formatCensusReport(fields, skipped));
    return skipped.length > 0 ? 1 : 0;
  } finally {
    await store.close();
  }
}

/** Read-only: reports counts per mapped field for one landing run; never writes. */
export async function runTextCensus(args: readonly string[], deps: CommandDeps): Promise<number> {
  const [flag, ...rest] = args;
  const runId = flag?.startsWith(RUN_FLAG) ? flag.slice(RUN_FLAG.length) : undefined;
  if (runId === undefined || rest.length > 0 || !UUID_PATTERN.test(runId)) {
    deps.err(USAGE);
    return 2;
  }
  try {
    return await runCensus(runId, deps);
  } catch (error) {
    deps.err(`${safeErrorText(error)}\n`);
    return 1;
  }
}
