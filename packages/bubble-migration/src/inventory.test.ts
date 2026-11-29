import { describe, expect, it } from 'vitest';
import { EXTRACT_TYPES, NEVER_EXTRACT_TYPES, type InventoryType } from './inventory';
import { normalizeDisplay, readSnapshot, resolveTypeKey } from './meta';

const ALL: readonly InventoryType[] = [...EXTRACT_TYPES, ...NEVER_EXTRACT_TYPES];

describe('inventory', () => {
  it('has 39 extract and 3 never-extract entries with unique, non-overlapping keys', () => {
    expect(EXTRACT_TYPES).toHaveLength(39);
    expect(NEVER_EXTRACT_TYPES).toHaveLength(3);
    expect(new Set(ALL.map((t) => t.key)).size).toBe(42);
    expect(new Set(ALL.map((t) => t.display)).size).toBe(42);
  });

  it('redacts exactly the ticket fields', () => {
    const redacted = ALL.filter((t) => t.redactedFields.length > 0).map((t) => [
      t.display,
      t.redactedFields.map((f) => f.display),
    ]);
    expect(redacted).toEqual([
      ['User', ['Cronofy Access token', 'Cronofy Refresh token', 'Cronofy Temp Link Token']],
      ['Meeting Participants', ['Daily Token']],
    ]);
  });

  it.each(ALL.map((t) => [t.display, t] as const))(
    '%s resolves against the snapshot',
    async (_n, entry) => {
      const snapshot = await readSnapshot();
      const type = snapshot.types[entry.key];
      const neverExtract = NEVER_EXTRACT_TYPES.some((t) => t.key === entry.key);
      if (neverExtract && type === undefined) return;
      expect(type).toBeDefined();
      expect(resolveTypeKey(snapshot, entry.display)).toBe(entry.key);
      for (const redacted of entry.redactedFields) {
        const field = type?.fields.find((f) => f.id === redacted.id);
        expect(field).toBeDefined();
        expect(normalizeDisplay(field?.display ?? '')).toBe(redacted.display);
      }
    }
  );
});
