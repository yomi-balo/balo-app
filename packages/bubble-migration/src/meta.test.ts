import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import {
  SNAPSHOT_PATH,
  normalizeDisplay,
  parseMeta,
  readMetaFile,
  readSnapshot,
  resolveTypeKey,
  serializeMeta,
  writeSnapshot,
  type BubbleMeta,
} from './meta';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const sample = {
  get: ['b', 'a'],
  post: ['x'],
  types: {
    t2: {
      display: '📞 Thing',
      fields: [
        { id: 'z', display: 'Z', type: 'text' },
        { id: 'a', display: 'A', type: 'number' },
      ],
    },
    t1: { display: 'Other', fields: [] },
  },
  app_data: { domain: 'd', appname: 'x', app_version: 'live' },
};

describe('parseMeta', () => {
  it('drops post and keeps get/types/app_data', () => {
    const meta = parseMeta(sample);
    expect(Object.keys(meta).sort()).toEqual(['app_data', 'get', 'types']);
  });

  it.each([
    ['null', null, '$'],
    ['bad get', { ...sample, get: 'x' }, '$.get'],
    ['bad types', { ...sample, types: [] }, '$.types'],
    ['bad app_data', { ...sample, app_data: null }, '$.app_data'],
    ['bad type', { ...sample, types: { t: 5 } }, '$.types["t"]'],
    [
      'bad display',
      { ...sample, types: { t: { display: 1, fields: [] } } },
      '$.types["t"].display',
    ],
    [
      'bad fields',
      { ...sample, types: { t: { display: 'a', fields: {} } } },
      '$.types["t"].fields',
    ],
    [
      'bad field',
      { ...sample, types: { t: { display: 'a', fields: [1] } } },
      '$.types["t"].fields[0]',
    ],
  ])('throws naming the path for %s', (_n, input, path) => {
    expect(() => parseMeta(input)).toThrow(path);
  });

  it('throws on a malformed field without echoing its value', () => {
    const bad = {
      ...sample,
      types: { t: { display: 'a', fields: [{ id: 'SECRET_VALUE', display: 'd', type: 9 }] } },
    };
    expect(() => parseMeta(bad)).toThrow('$.types["t"].fields[0].type');
    expect(() => parseMeta(bad)).not.toThrow(/SECRET_VALUE/);
  });

  it.each(['id', 'display', 'type'])('rejects a non-string field %s', (key) => {
    const field = { id: 'a', display: 'b', type: 'c', [key]: 1 };
    expect(() => parseMeta({ ...sample, types: { t: { display: 'a', fields: [field] } } })).toThrow(
      `.${key}`
    );
  });
});

describe('app_data allowlist', () => {
  it('drops an allowlisted key whose value is not a string or boolean', () => {
    const meta = parseMeta({
      ...sample,
      app_data: { appname: 'a', domain: { nested: 'secret' }, app_version: 3 },
    });
    expect(meta.app_data).toEqual({ appname: 'a' });
  });

  it('keeps only the allowlisted keys', () => {
    const meta = parseMeta({
      ...sample,
      app_data: {
        appname: 'a',
        app_version: 'live',
        domain: 'd',
        use_captions_for_get: true,
        favicon: 'x',
        extra: 1,
      },
    });
    expect(Object.keys(meta.app_data).sort()).toEqual([
      'app_version',
      'appname',
      'domain',
      'use_captions_for_get',
    ]);
  });
});

describe('serializeMeta', () => {
  it('sorts keys, get and fields, ends with a newline', () => {
    const text = serializeMeta(parseMeta(sample));
    const parsed = JSON.parse(text) as BubbleMeta;
    expect(text.endsWith('}\n')).toBe(true);
    expect(parsed.get).toEqual(['a', 'b']);
    expect(Object.keys(parsed.types)).toEqual(['t1', 't2']);
    expect(parsed.types.t2?.fields.map((f) => f.id)).toEqual(['a', 'z']);
    expect(Object.keys(parsed.app_data)).toEqual(['app_version', 'appname', 'domain']);
    expect(text).toContain('📞');
  });
});

describe('normalizeDisplay / resolveTypeKey', () => {
  it('strips leading emoji and whitespace only', () => {
    expect(normalizeDisplay('🗑️ 📞 Guest (External)')).toBe('Guest (External)');
    expect(normalizeDisplay("🔤 User's Language")).toBe("User's Language");
    expect(normalizeDisplay('User')).toBe('User');
  });

  it('resolves a unique match and returns undefined for none or several', () => {
    const meta = parseMeta({
      get: [],
      app_data: {},
      types: {
        a: { display: '📞 Same', fields: [] },
        b: { display: '📂 Same', fields: [] },
        c: { display: 'Solo', fields: [] },
      },
    });
    expect(resolveTypeKey(meta, 'Solo')).toBe('c');
    expect(resolveTypeKey(meta, 'Same')).toBeUndefined();
    expect(resolveTypeKey(meta, 'Nope')).toBeUndefined();
  });
});

describe('committed snapshot', () => {
  it('is byte-stable under serializeMeta and carries no post key', async () => {
    const text = await readFile(SNAPSHOT_PATH, 'utf8');
    expect(serializeMeta(await readSnapshot())).toBe(text);
    expect(Object.keys(JSON.parse(text) as object).sort()).toEqual(['app_data', 'get', 'types']);
  });

  it('keeps fields sorted by id in every type', async () => {
    const snapshot = await readSnapshot();
    for (const type of Object.values(snapshot.types)) {
      const ids = type.fields.map((f) => f.id);
      expect(ids).toEqual([...ids].sort());
    }
  });
});

describe('readMetaFile', () => {
  it('names the path, not the content, for invalid JSON', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'bubble-'));
    const path = join(dir, 'bad.json');
    await writeFile(path, 'SENTINEL_BODY {', 'utf8');
    await expect(readMetaFile(path)).rejects.toThrow(`${path} is not valid JSON`);
    await expect(readMetaFile(path)).rejects.not.toThrow(/SENTINEL_BODY/);
  });
});

describe('writeSnapshot', () => {
  it('round-trips through a file', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'bubble-'));
    const path = join(dir, 's.json');
    const meta = parseMeta(sample);
    await writeSnapshot(meta, path);
    expect(await readFile(path, 'utf8')).toBe(serializeMeta(meta));
    expect(await readSnapshot(path)).toEqual(JSON.parse(serializeMeta(meta)));
  });
});
