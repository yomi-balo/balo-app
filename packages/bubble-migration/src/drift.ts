import { ExtractError } from './contract';
import { EXTRACT_TYPES, type InventoryType } from './inventory';
import type { BubbleMeta } from './meta';

export interface FieldChange {
  id: string;
  from: string;
  to: string;
}

export interface TypeDrift {
  key: string;
  display: string;
  status: 'ok' | 'drift' | 'not_exposed';
  missing: string[];
  typeChanged: FieldChange[];
  captionChanged: FieldChange[];
  added: string[];
  typeCaptionChanged: { from: string; to: string } | null;
}

function compareType(
  entry: InventoryType,
  live: BubbleMeta,
  liveGet: ReadonlySet<string>,
  snapshot: BubbleMeta
): TypeDrift {
  const base = { key: entry.key, display: entry.display };
  const snapType = snapshot.types[entry.key];
  if (snapType === undefined) {
    throw new ExtractError(`${entry.key} missing from snapshot; re-run snapshot`);
  }
  if (!liveGet.has(entry.key)) {
    return {
      ...base,
      status: 'not_exposed',
      missing: [],
      typeChanged: [],
      captionChanged: [],
      added: [],
      typeCaptionChanged: null,
    };
  }
  const liveType = live.types[entry.key] ?? { display: snapType.display, fields: [] };
  const liveById = new Map(liveType.fields.map((f) => [f.id, f]));
  const snapIds = new Set(snapType.fields.map((f) => f.id));
  const missing: string[] = [];
  const typeChanged: FieldChange[] = [];
  const captionChanged: FieldChange[] = [];
  for (const field of snapType.fields) {
    const current = liveById.get(field.id);
    if (current === undefined) {
      missing.push(field.id);
      continue;
    }
    if (current.type !== field.type) {
      typeChanged.push({ id: field.id, from: field.type, to: current.type });
    }
    if (current.display !== field.display) {
      captionChanged.push({ id: field.id, from: field.display, to: current.display });
    }
  }
  const added = liveType.fields.filter((f) => !snapIds.has(f.id)).map((f) => f.id);
  const typeCaptionChanged =
    liveType.display === snapType.display ? null : { from: snapType.display, to: liveType.display };
  const drifted =
    missing.length > 0 ||
    typeChanged.length > 0 ||
    captionChanged.length > 0 ||
    typeCaptionChanged !== null;
  return {
    ...base,
    status: drifted ? 'drift' : 'ok',
    missing,
    typeChanged,
    captionChanged,
    added,
    typeCaptionChanged,
  };
}

/**
 * Compares live against the snapshot per type; a field is identified by (type key, field id).
 * A type is exposed when live `get` lists it. A listed type with no live schema reports every
 * snapshot field as missing, so it drifts rather than passing unchecked.
 */
export function checkDrift(
  live: BubbleMeta,
  snapshot: BubbleMeta,
  types: readonly InventoryType[] = EXTRACT_TYPES
): TypeDrift[] {
  const liveGet = new Set(live.get);
  return types.map((entry) => compareType(entry, live, liveGet, snapshot));
}

export function hasDrift(results: readonly TypeDrift[]): boolean {
  return results.some((r) => r.status === 'drift');
}

function typeLines(r: TypeDrift): string[] {
  const typeCaption = r.typeCaptionChanged
    ? [`  ~ type caption: "${r.typeCaptionChanged.from}" → "${r.typeCaptionChanged.to}"`]
    : [];
  return [
    ...typeCaption,
    ...r.missing.map((id) => `  - missing ${id}`),
    ...r.typeChanged.map((c) => `  ~ type ${c.id}: ${c.from} → ${c.to}`),
    ...r.captionChanged.map((c) => `  ~ caption ${c.id}: "${c.from}" → "${c.to}"`),
    ...r.added.map((id) => `  + new ${id} (warning)`),
  ];
}

export function formatDriftReport(results: readonly TypeDrift[]): string {
  const lines: string[] = [];
  for (const r of results) {
    if (r.status === 'not_exposed') {
      lines.push(`${r.display} [${r.key}]: not exposed`);
    } else if (r.status === 'drift' || r.added.length > 0) {
      lines.push(`${r.display} [${r.key}]: ${r.status}`, ...typeLines(r));
    }
  }
  const count = (s: TypeDrift['status']): number => results.filter((r) => r.status === s).length;
  lines.push(`${count('ok')} ok / ${count('drift')} drift / ${count('not_exposed')} not exposed`);
  return `${lines.join('\n')}\n`;
}
