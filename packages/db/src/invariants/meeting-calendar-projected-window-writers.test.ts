import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { listSourceFiles, stripComments, toDisplayPath } from '@balo/shared/testing';

/**
 * ⚠⚠ INVARIANT (BAL-656) — `meeting_calendar_events.projected_start` / `projected_end` HAVE
 * EXACTLY TWO WRITERS, AND THE STAMP HAS EXACTLY TWO CALLERS.
 *
 * The projected window is the window Balo last wrote to the vendor event. The calendar drift
 * check compares the event it reads back against it: a window that moved without a matching
 * vendor write reads as Balo's own change, and a real expert move is then never restored (or a
 * correct event is "restored" to a stale time). So the window may be written only where a
 * vendor write is known to have landed:
 *
 *   · `recordProviderEvent` — the create / adopt record, after the vendor answered.
 *   · `stampProjectedWindow` — after a vendor UPDATE answered success, called only from the
 *     amend job and the drift restore.
 *
 * ⚠ WHAT THE SCAN SEES. Three rules, each with a fixture-backed positive control below:
 *
 *   1. WRITERS. Every non-test `.ts` file under `repositories/` is parsed with the TypeScript
 *      compiler (syntax only), so comments never count. Each `.insert(<table>)` /
 *      `.update(<table>)` on `meetingCalendarEvents` — the plain import, an `as` alias, a
 *      namespace member or a `const` copy — is credited to its nearest NAMED enclosing function
 *      (anonymous callbacks are looked through). That function is a window writer when its body
 *      names `projectedStart` or `projectedEnd`. The writers must be exactly the two above.
 *   2. RAW NAME. No non-test repository source names `projected_start` / `projected_end`
 *      (comments stripped first), which closes raw `sql` and string-built SQL.
 *   3. CALLERS. Across `apps/api/src`, `apps/web/src` and `packages/db/src` (non-test), the only
 *      files that reference `stampProjectedWindow` — as an identifier, so a destructure or an
 *      alias counts as well as a call — are `jobs/meeting-calendar-amend.ts` and
 *      `services/consultation-events/restore-calendar-drift.ts`. The defining method's own
 *      name is not a reference.
 *
 * ⚠ COVERAGE BOUNDARY, NAMED. A write payload built in ANOTHER function and passed in, or a
 * write through a table handed in as a parameter, is invisible to a per-function scan. No
 * repository does either for this table today.
 */

const REPO_ROOT = fileURLToPath(new URL('../../../../', import.meta.url));
const REPO_DIR_DISPLAY = 'packages/db/src/repositories/';
const SELF_PATH = fileURLToPath(import.meta.url);

const TABLE = 'meetingCalendarEvents';
const COLUMNS: ReadonlySet<string> = new Set(['projectedStart', 'projectedEnd']);
const RAW_COLUMNS: readonly string[] = ['projected_start', 'projected_end'];
const STAMP = 'stampProjectedWindow';
const DEFINING_FILE = 'packages/db/src/repositories/meeting-calendar-events.ts';

const EXPECTED_WRITERS: readonly string[] = [
  'meeting-calendar-events.ts:recordProviderEvent',
  'meeting-calendar-events.ts:stampProjectedWindow',
];

const EXPECTED_STAMP_CALLERS: readonly string[] = [
  'apps/api/src/jobs/meeting-calendar-amend.ts',
  'apps/api/src/services/consultation-events/restore-calendar-drift.ts',
];

// ── AST helpers ───────────────────────────────────────────────────────

function parse(file: string, text: string): ts.SourceFile {
  return ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
}

function descendants(root: ts.Node): ts.Node[] {
  const out: ts.Node[] = [];
  const visit = (node: ts.Node): void => {
    out.push(node);
    ts.forEachChild(node, visit);
  };
  visit(root);
  return out;
}

function unwrap(expr: ts.Expression): ts.Expression {
  let current = expr;
  while (
    ts.isParenthesizedExpression(current) ||
    ts.isAsExpression(current) ||
    ts.isSatisfiesExpression(current) ||
    ts.isNonNullExpression(current)
  ) {
    current = current.expression;
  }
  return current;
}

function isTableRef(expr: ts.Expression, aliases: ReadonlySet<string>): boolean {
  const node = unwrap(expr);
  if (ts.isIdentifier(node)) return aliases.has(node.text);
  if (ts.isPropertyAccessExpression(node)) return node.name.text === TABLE;
  return false;
}

/** Every local name bound to the table: the import under any alias, plus `const` copies. */
function tableAliases(nodes: readonly ts.Node[]): Set<string> {
  const aliases = new Set<string>([TABLE]);
  for (const node of nodes) {
    if (ts.isImportSpecifier(node) && (node.propertyName ?? node.name).text === TABLE) {
      aliases.add(node.name.text);
    }
  }
  for (const node of nodes) {
    if (
      ts.isVariableDeclaration(node) &&
      ts.isIdentifier(node.name) &&
      node.initializer !== undefined &&
      isTableRef(node.initializer, aliases)
    ) {
      aliases.add(node.name.text);
    }
  }
  return aliases;
}

function propertyNameText(name: ts.PropertyName): string | undefined {
  return ts.isIdentifier(name) || ts.isStringLiteralLike(name) ? name.text : undefined;
}

/** The name a function-like node is declared or bound under, or `undefined` when anonymous. */
function functionName(node: ts.Node): string | undefined {
  if (ts.isFunctionDeclaration(node) || ts.isMethodDeclaration(node)) {
    return node.name === undefined ? undefined : propertyNameText(node.name);
  }
  if (ts.isArrowFunction(node) || ts.isFunctionExpression(node)) {
    if (ts.isFunctionExpression(node) && node.name !== undefined) return node.name.text;
    const parent = node.parent;
    if (ts.isVariableDeclaration(parent) && ts.isIdentifier(parent.name)) return parent.name.text;
    if (ts.isPropertyAssignment(parent)) return propertyNameText(parent.name);
  }
  return undefined;
}

function enclosingNamedFunction(node: ts.Node): { name: string; node: ts.Node } | undefined {
  let current: ts.Node | undefined = node.parent;
  while (current !== undefined) {
    const name = functionName(current);
    if (name !== undefined) return { name, node: current };
    current = current.parent;
  }
  return undefined;
}

function namesWindowColumn(root: ts.Node): boolean {
  return descendants(root).some(
    (n) => (ts.isIdentifier(n) || ts.isStringLiteralLike(n)) && COLUMNS.has(n.text)
  );
}

// ── Rule 1: writers ───────────────────────────────────────────────────

interface TableWrite {
  /** `file:function` the write is credited to. */
  key: string;
  namesWindow: boolean;
}

/** Every `.insert(<table>)` / `.update(<table>)` in one file, credited to its named function. */
function tableWrites(file: string, text: string): TableWrite[] {
  const source = parse(file, text);
  const nodes = descendants(source);
  const aliases = tableAliases(nodes);
  return nodes.flatMap((node) => {
    if (!ts.isCallExpression(node)) return [];
    const callee = unwrap(node.expression);
    const [target] = node.arguments;
    const isWrite =
      ts.isPropertyAccessExpression(callee) &&
      (callee.name.text === 'insert' || callee.name.text === 'update');
    if (!isWrite || target === undefined || !isTableRef(target, aliases)) return [];
    const enclosing = enclosingNamedFunction(node);
    return [
      {
        key: `${file}:${enclosing?.name ?? '<module>'}`,
        namesWindow: namesWindowColumn(enclosing?.node ?? source),
      },
    ];
  });
}

/** The distinct `file:function` keys that write the projected window, sorted. */
function windowWriters(writes: readonly TableWrite[]): string[] {
  return [...new Set(writes.filter((w) => w.namesWindow).map((w) => w.key))].sort();
}

// ── Rule 2: raw column names ──────────────────────────────────────────

function namesRawColumn(text: string): boolean {
  const stripped = stripComments(text);
  return RAW_COLUMNS.some((column) => stripped.includes(column));
}

// ── Rule 3: stamp references ──────────────────────────────────────────

/** Identifiers named `stampProjectedWindow` that are not the defining method's own name. */
function stampReferenceCount(file: string, text: string): number {
  return descendants(parse(file, text)).filter((node) => {
    if (!ts.isIdentifier(node) || node.text !== STAMP) return false;
    const parent = node.parent;
    const isDeclarationName =
      (ts.isMethodDeclaration(parent) ||
        ts.isPropertyAssignment(parent) ||
        ts.isPropertySignature(parent) ||
        ts.isFunctionDeclaration(parent)) &&
      parent.name === node;
    return !isDeclarationName;
  }).length;
}

// ── Sources ───────────────────────────────────────────────────────────

const REPOSITORY_SOURCES = listSourceFiles({
  repoRoot: REPO_ROOT,
  rootNames: ['packages/db/src/repositories'],
  selfPath: SELF_PATH,
}).map((abs) => {
  const display = toDisplayPath(REPO_ROOT, abs);
  return { file: display.slice(REPO_DIR_DISPLAY.length), text: readFileSync(abs, 'utf8') };
});

const STAMP_MENTIONING_SOURCES = listSourceFiles({
  repoRoot: REPO_ROOT,
  rootNames: ['apps/api/src', 'apps/web/src', 'packages/db/src'],
  selfPath: SELF_PATH,
})
  .map((abs) => ({ file: toDisplayPath(REPO_ROOT, abs), text: readFileSync(abs, 'utf8') }))
  .filter((s) => s.text.includes(STAMP));

// ── Tests ─────────────────────────────────────────────────────────────

describe('INVARIANT: the projected calendar window has two writers and two stamp callers (BAL-656)', () => {
  const writes = REPOSITORY_SOURCES.flatMap((s) => tableWrites(s.file, s.text));

  it('⚠ POSITIVE CONTROL — the scan finds table writes that do not name the window', () => {
    const plain = writes.filter((w) => !w.namesWindow).map((w) => w.key);
    expect(plain).toContain('meeting-calendar-events.ts:recordIcsDelivery');
    expect(plain).toContain('meeting-calendar-events.ts:softDeleteByMeetingAndParty');
  });

  it('⚠ POSITIVE CONTROL — writers are credited under every function-header shape and alias', () => {
    const fixture = [
      "import { meetingCalendarEvents as mce } from '../schema';",
      "import * as schema from '../schema';",
      'const copy = schema.meetingCalendarEvents;',
      'async function declared(tx) {',
      '  await tx.update(meetingCalendarEvents).set({ projectedStart: a, projectedEnd: b });',
      '}',
      'const arrow = async (tx) => tx.update(mce).set({ projectedEnd: b });',
      'export const repo = {',
      '  property: async (tx) => tx.insert(copy).values({ projectedStart: a }),',
      '  method(input) {',
      '    return db.transaction(async (tx) => {',
      '      const set = {};',
      '      set.projectedStart = input.a;',
      '      await tx.update(schema.meetingCalendarEvents).set(set);',
      '    });',
      '  },',
      '  notAWriter(tx) { return tx.update(meetingCalendarEvents).set({ sequence: 1 }); },',
      '  otherTable(tx) { return tx.update(meetings).set({ projectedStart: a }); },',
      '};',
    ].join('\n');
    expect(windowWriters(tableWrites('fixture.ts', fixture))).toEqual([
      'fixture.ts:arrow',
      'fixture.ts:declared',
      'fixture.ts:method',
      'fixture.ts:property',
    ]);
  });

  it('⚠ POSITIVE CONTROL — a raw column name is detected in code and ignored in comments', () => {
    expect(namesRawColumn('await tx.execute(sql`update x set projected_start = now()`);')).toBe(
      true
    );
    expect(namesRawColumn("const col = 'projected_end';")).toBe(true);
    expect(namesRawColumn('// projected_start is written by two functions\nconst x = 1;')).toBe(
      false
    );
  });

  it(`⚠ POSITIVE CONTROL — every reference to ${STAMP} counts, its declaration does not`, () => {
    const fixture = [
      'export const repo = {',
      `  async ${STAMP}(input) { return true; },`,
      '};',
      `await repo.${STAMP}({ id });`,
      `const { ${STAMP} } = repo;`,
      `const alias = repo.${STAMP};`,
      `// repo.${STAMP}(commented)`,
      `const text = '${STAMP}';`,
    ].join('\n');
    expect(stampReferenceCount('fixture.ts', fixture)).toBe(3);
  });

  it('the repository functions that write the projected window are exactly the two writers', () => {
    expect(windowWriters(writes)).toEqual(EXPECTED_WRITERS);
  });

  it('no repository source names the raw projected_start / projected_end columns', () => {
    const offenders = REPOSITORY_SOURCES.filter((s) => namesRawColumn(s.text)).map((s) => s.file);
    expect(offenders).toEqual([]);
  });

  it(`${STAMP} is referenced only by the amend job and the drift restore`, () => {
    const callers = STAMP_MENTIONING_SOURCES.filter(
      (s) => stampReferenceCount(s.file, s.text) > 0
    ).map((s) => s.file);
    expect(callers.filter((file) => file !== DEFINING_FILE).sort()).toEqual(EXPECTED_STAMP_CALLERS);
  });

  it(`${STAMP} is never referenced inside its own repository besides its declaration`, () => {
    const definer = STAMP_MENTIONING_SOURCES.find((s) => s.file === DEFINING_FILE);
    expect(
      definer,
      `${DEFINING_FILE} did not resolve or no longer declares ${STAMP}`
    ).toBeDefined();
    expect(stampReferenceCount(DEFINING_FILE, definer?.text ?? '')).toBe(0);
  });
});
