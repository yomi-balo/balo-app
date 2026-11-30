import { ExtractError } from './contract';
import type { InventoryType } from './inventory';

/**
 * Shallow copy without any key spelled as a redacted field's caption or id, so the secret is
 * dropped whether Bubble keys the row by caption (captions on) or by field id (captions off).
 */
export function redactPayload(
  result: Readonly<Record<string, unknown>>,
  fields: InventoryType['redactedFields']
): Record<string, unknown> {
  const redacted = new Set(fields.flatMap((field) => [field.display, field.id]));
  const copy: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(result)) {
    if (!redacted.has(key)) copy[key] = value;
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
