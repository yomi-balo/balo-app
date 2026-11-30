import { ExtractError } from './contract';
import type { InventoryType } from './inventory';
import type { BubbleMeta } from './meta';

/**
 * Every spelling under which Bubble may key a redacted field: its id, the inventory caption and the
 * caption exactly as the reviewed snapshot records it. A field the snapshot lacks stops the run.
 */
export function redactionKeys(type: InventoryType, snapshot: BubbleMeta): ReadonlySet<string> {
  const keys = new Set<string>();
  if (type.redactedFields.length === 0) return keys;
  const snapshotFields = snapshot.types[type.key]?.fields ?? [];
  for (const field of type.redactedFields) {
    const reviewed = snapshotFields.find((candidate) => candidate.id === field.id);
    if (reviewed === undefined) {
      throw new ExtractError(
        `${type.key}: redacted field ${field.id} is missing from the snapshot; re-run snapshot and review redaction`
      );
    }
    keys.add(field.id);
    keys.add(field.display);
    keys.add(reviewed.display);
  }
  return keys;
}

/** Shallow copy without any key in `keys`, so the secret is dropped whichever way Bubble keys the row. */
export function redactPayload(
  result: Readonly<Record<string, unknown>>,
  keys: ReadonlySet<string>
): Record<string, unknown> {
  const copy: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(result)) {
    if (!keys.has(key)) copy[key] = value;
  }
  return copy;
}

/** Postgres jsonb cannot store U+0000 in a string or key. */
export function containsNul(value: unknown): boolean {
  if (typeof value === 'string') return value.includes('\u0000');
  if (Array.isArray(value)) return value.some(containsNul);
  if (typeof value === 'object' && value !== null) {
    return Object.entries(value).some(([key, item]) => containsNul(key) || containsNul(item));
  }
  return false;
}

export function assertNoNul(typeKey: string, payload: Record<string, unknown>): void {
  if (containsNul(payload)) {
    throw new ExtractError(`${typeKey}: payload contains NUL; jsonb cannot store it`);
  }
}
