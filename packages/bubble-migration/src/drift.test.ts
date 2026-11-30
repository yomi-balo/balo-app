import { beforeEach, describe, expect, it } from 'vitest';
import { ExtractError } from './contract';
import { checkDrift, formatDriftReport, hasDrift } from './drift';
import { EXTRACT_TYPES } from './inventory';
import { parseMeta, readSnapshot, type BubbleMeta } from './meta';

const EXPERT = '👤profile:expert';
let snapshot: BubbleMeta;
let live: BubbleMeta;

function expertDrift(l: BubbleMeta): ReturnType<typeof checkDrift>[number] {
  const found = checkDrift(l, snapshot).find((r) => r.key === EXPERT);
  if (found === undefined) throw new Error('expert result missing');
  return found;
}

function expertFields(m: BubbleMeta): BubbleMeta['types'][string]['fields'] {
  const type = m.types[EXPERT];
  if (type === undefined) throw new Error('expert type missing');
  return type.fields;
}

beforeEach(async () => {
  snapshot = await readSnapshot();
  live = structuredClone(snapshot);
});

describe('checkDrift', () => {
  it('reports every extract type ok against the snapshot itself', () => {
    const results = checkDrift(live, snapshot);
    expect(results).toHaveLength(39);
    expect(results.every((r) => r.status === 'ok')).toBe(true);
    expect(hasDrift(results)).toBe(false);
  });

  it('flags a renamed field as missing plus added', () => {
    const [first] = expertFields(live);
    if (first === undefined) throw new Error('no fields');
    const oldId = first.id;
    first.id = `${oldId}_renamed`;
    const result = expertDrift(live);
    expect(result.status).toBe('drift');
    expect(result.missing).toEqual([oldId]);
    expect(result.added).toEqual([`${oldId}_renamed`]);
  });

  it('flags a changed field type', () => {
    const [first] = expertFields(live);
    if (first === undefined) throw new Error('no fields');
    const from = first.type;
    first.type = `${from}_x`;
    const result = expertDrift(live);
    expect(result.status).toBe('drift');
    expect(result.typeChanged).toEqual([{ id: first.id, from, to: `${from}_x` }]);
  });

  it('flags a changed caption', () => {
    const [first] = expertFields(live);
    if (first === undefined) throw new Error('no fields');
    const from = first.display;
    first.display = `🆕 ${from}`;
    const result = expertDrift(live);
    expect(result.status).toBe('drift');
    expect(result.captionChanged).toEqual([{ id: first.id, from, to: `🆕 ${from}` }]);
  });

  it('flags a changed type-level caption', () => {
    const type = live.types[EXPERT];
    if (type === undefined) throw new Error('expert type missing');
    const from = type.display;
    type.display = `${from} v2`;
    const result = expertDrift(live);
    expect(result.status).toBe('drift');
    expect(result.typeCaptionChanged).toEqual({ from, to: `${from} v2` });
    expect(formatDriftReport(checkDrift(live, snapshot))).toContain(
      `~ type caption: "${from}" → "${from} v2"`
    );
  });

  it('only warns on a new field', () => {
    expertFields(live).push({ id: 'brand_new', display: 'Brand new', type: 'text' });
    const results = checkDrift(live, snapshot);
    expect(results.find((r) => r.key === EXPERT)?.status).toBe('ok');
    expect(hasDrift(results)).toBe(false);
    expect(formatDriftReport(results)).toContain('+ new brand_new (warning)');
  });

  it('treats a type absent from live get as not exposed, even while types still lists it', () => {
    const results = checkDrift({ ...live, get: live.get.filter((k) => k !== EXPERT) }, snapshot);
    expect(live.types[EXPERT]).toBeDefined();
    expect(results.find((r) => r.key === EXPERT)?.status).toBe('not_exposed');
    expect(hasDrift(results)).toBe(false);
    expect(formatDriftReport(results)).toContain('not exposed');
  });

  it('reports a type listed in get but absent from types as drift with every field missing', () => {
    delete live.types[EXPERT];
    const result = expertDrift(live);
    expect(result.status).toBe('drift');
    expect(result.missing).toEqual(snapshot.types[EXPERT]?.fields.map((f) => f.id));
  });

  it('throws when an inventory type is missing from the snapshot', () => {
    const { [EXPERT]: _removed, ...rest } = snapshot.types;
    const thin = parseMeta({ ...snapshot, types: rest });
    expect(() => checkDrift(live, thin, EXTRACT_TYPES)).toThrow(ExtractError);
    expect(() => checkDrift(live, thin, EXTRACT_TYPES)).toThrow(
      `${EXPERT} missing from snapshot; re-run snapshot`
    );
  });
});

describe('formatDriftReport', () => {
  it('prints each drift kind and a summary, never raw JSON', () => {
    const fields = expertFields(live);
    const [a, b, c] = fields;
    if (!a || !b || !c) throw new Error('need fields');
    a.id = `${a.id}_r`;
    b.type = 'changed';
    c.display = 'changed';
    const report = formatDriftReport(checkDrift(live, snapshot));
    expect(report).toMatch(/^ {2}- missing /m);
    expect(report).toMatch(/^ {2}~ type .+ → changed$/m);
    expect(report).toMatch(/^ {2}~ caption .+ → "changed"$/m);
    expect(report).toContain('38 ok / 1 drift / 0 not exposed');
    expect(report).not.toContain('{');
  });
});
