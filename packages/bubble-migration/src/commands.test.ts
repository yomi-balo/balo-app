import { describe, expect, it } from 'vitest';
import { fetchMeta } from './client';
import { runCommand, type CommandDeps } from './commands';
import { SNAPSHOT_PATH, readSnapshot, serializeMeta, type BubbleMeta } from './meta';

interface Harness {
  deps: CommandDeps;
  out: string[];
  err: string[];
  written: BubbleMeta[];
}

function harness(over: Partial<CommandDeps> = {}): Harness {
  const out: string[] = [];
  const err: string[] = [];
  const written: BubbleMeta[] = [];
  const deps: CommandDeps = {
    fetchMeta: () => readSnapshot(),
    readSnapshot: () => readSnapshot(),
    writeSnapshot: async (m) => {
      written.push(m);
    },
    readLive: () => readSnapshot(),
    out: (s) => out.push(s),
    err: (s) => err.push(s),
    ...over,
  };
  return { deps, out, err, written };
}

describe('runCommand', () => {
  it('snapshot fetches, writes and summarises', async () => {
    const h = harness();
    expect(await runCommand(['snapshot'], h.deps)).toBe(0);
    expect(h.written).toHaveLength(1);
    expect(h.out.join('')).toMatch(
      /^wrote 53 types \/ 947 fields to schema\/bubble-meta\.snapshot\.json\n$/
    );
  });

  it('drops a literal -- and checks drift against the real snapshot via --live', async () => {
    const h = harness();
    expect(await runCommand(['--', 'check-drift', `--live=${SNAPSHOT_PATH}`], h.deps)).toBe(0);
    expect(h.out.join('')).toContain('39 ok / 0 drift / 0 not exposed');
  });

  it('check-drift without --live fetches live meta', async () => {
    const h = harness();
    expect(await runCommand(['check-drift'], h.deps)).toBe(0);
  });

  it('exits 1 with a readable diff when a field is renamed', async () => {
    const live = structuredClone(await readSnapshot());
    const field = live.types['👤profile:expert']?.fields[0];
    if (field === undefined) throw new Error('no field');
    const oldId = field.id;
    field.id = `${oldId}_renamed`;
    const h = harness({ readLive: async () => live });
    expect(await runCommand(['check-drift', '--live=x'], h.deps)).toBe(1);
    expect(h.err.join('')).toContain(`- missing ${oldId}`);
    expect(h.err.join('')).toContain('1 drift');
  });

  it('prints usage and returns 2 for an unknown command', async () => {
    const h = harness();
    expect(await runCommand(['nope'], h.deps)).toBe(2);
    expect(h.err.join('')).toContain('Usage');
  });

  it.each([
    ['an Error', new Error('boom'), 'boom\n'],
    ['a non-Error', 'plain', 'plain\n'],
  ])(
    'returns 1 with only the message when a dependency throws %s',
    async (_n, thrown, expected) => {
      const h = harness({
        fetchMeta: async () => {
          throw thrown;
        },
      });
      expect(await runCommand(['snapshot'], h.deps)).toBe(1);
      expect(h.err.join('')).toBe(expected);
    }
  );

  it('never prints the token or a response body', async () => {
    const snapshotJson = serializeMeta(await readSnapshot());
    const fake = (async () =>
      new Response(snapshotJson.replace('"get"', '"post": ["SENTINEL_BODY"], "get"'), {
        status: 200,
      })) as unknown as typeof fetch;
    const failing = (async () =>
      new Response('SENTINEL_BODY', { status: 500 })) as unknown as typeof fetch;
    for (const fetchImpl of [fake, failing]) {
      for (const command of ['snapshot', 'check-drift']) {
        const h = harness({ fetchMeta: () => fetchMeta({ token: 'SENTINEL_TOKEN', fetchImpl }) });
        await runCommand([command], h.deps);
        const all = [...h.out, ...h.err, ...JSON.stringify(h.written)].join('');
        expect(all).not.toContain('SENTINEL_TOKEN');
        expect(all).not.toContain('SENTINEL_BODY');
      }
    }
  });

  it('keeps a 2xx HTML body out of the output', async () => {
    const html = (async () =>
      new Response('<html>SENTINEL_BODY</html>', { status: 200 })) as unknown as typeof fetch;
    const h = harness({ fetchMeta: () => fetchMeta({ fetchImpl: html }) });
    expect(await runCommand(['snapshot'], h.deps)).toBe(1);
    expect(h.err.join('')).toBe('Bubble meta response was not valid JSON\n');
  });
});
