import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { ExtractError } from './contract';
import { EXTRACT_TYPES, NEVER_EXTRACT_TYPES, type InventoryType } from './inventory';

export interface BubbleField {
  id: string;
  display: string;
  type: string;
}

export interface BubbleType {
  display: string;
  fields: BubbleField[];
}

export interface BubbleMeta {
  get: string[];
  types: Record<string, BubbleType>;
  app_data: Record<string, unknown>;
}

export const SNAPSHOT_PATH: string = fileURLToPath(
  new URL('../schema/bubble-meta.snapshot.json', import.meta.url)
);

/** Only these `app_data` keys are kept; the rest (favicon, URLs) is not schema. */
const APP_DATA_ALLOWLIST = ['appname', 'app_version', 'domain', 'use_captions_for_get'] as const;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function shapeError(path: string): ExtractError {
  return new ExtractError(`Bubble meta has an unexpected shape: ${path}`);
}

function parseField(value: unknown, path: string): BubbleField {
  if (!isRecord(value)) throw shapeError(path);
  const { id, display, type } = value;
  if (typeof id !== 'string') throw shapeError(`${path}.id`);
  if (typeof display !== 'string') throw shapeError(`${path}.display`);
  if (typeof type !== 'string') throw shapeError(`${path}.type`);
  return { id, display, type };
}

function parseType(value: unknown, path: string): BubbleType {
  if (!isRecord(value)) throw shapeError(path);
  const { display, fields } = value;
  if (typeof display !== 'string') throw shapeError(`${path}.display`);
  if (!Array.isArray(fields)) throw shapeError(`${path}.fields`);
  return {
    display,
    fields: fields.map((field: unknown, i: number) => parseField(field, `${path}.fields[${i}]`)),
  };
}

/** Narrows an untrusted /meta payload and drops `post`. Errors name the path, never the value. */
export function parseMeta(json: unknown): BubbleMeta {
  if (!isRecord(json)) throw shapeError('$');
  const { get, types, app_data: appData } = json;
  if (!Array.isArray(get) || !get.every((g): g is string => typeof g === 'string')) {
    throw shapeError('$.get');
  }
  if (!isRecord(types)) throw shapeError('$.types');
  if (!isRecord(appData)) throw shapeError('$.app_data');
  const parsedTypes: Record<string, BubbleType> = {};
  for (const [key, value] of Object.entries(types)) {
    parsedTypes[key] = parseType(value, `$.types[${JSON.stringify(key)}]`);
  }
  const safeAppData: Record<string, unknown> = {};
  for (const key of APP_DATA_ALLOWLIST) {
    const value = appData[key];
    if (typeof value === 'string' || typeof value === 'boolean') safeAppData[key] = value;
  }
  return { get: [...get], types: parsedTypes, app_data: safeAppData };
}

function sortValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortValue);
  if (isRecord(value)) {
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(value).sort(compareCodeUnits)) {
      sorted[key] = sortValue(value[key]);
    }
    return sorted;
  }
  return value;
}

function compareCodeUnits(a: string, b: string): number {
  if (a < b) return -1;
  return a > b ? 1 : 0;
}

/** Deterministic, Prettier-stable JSON: sorted keys, sorted `get` and `fields`, trailing newline. */
export function serializeMeta(meta: BubbleMeta): string {
  const types: Record<string, BubbleType> = {};
  for (const [key, type] of Object.entries(meta.types)) {
    types[key] = {
      display: type.display,
      fields: [...type.fields].sort((a, b) => compareCodeUnits(a.id, b.id)),
    };
  }
  const ordered: BubbleMeta = {
    get: [...meta.get].sort(compareCodeUnits),
    types,
    app_data: meta.app_data,
  };
  return `${JSON.stringify(sortValue(ordered), null, 2)}\n`;
}

/** Drops leading emoji/punctuation so a ticket name matches a Bubble caption. */
export function normalizeDisplay(display: string): string {
  return display.replace(/^[^\p{L}\p{N}]+/u, '').trim();
}

/** The single type key whose normalized caption equals `display`; undefined when none or several match. */
export function resolveTypeKey(meta: BubbleMeta, display: string): string | undefined {
  const matches = Object.entries(meta.types)
    .filter(([, type]) => normalizeDisplay(type.display) === display)
    .map(([key]) => key);
  const [only] = matches;
  return matches.length === 1 ? only : undefined;
}

export async function readSnapshot(path: string = SNAPSHOT_PATH): Promise<BubbleMeta> {
  return readMetaFile(path);
}

/** Parses JSON text; the error never echoes the text. */
export function parseJson(text: string, message: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    throw new ExtractError(message);
  }
}

export async function readMetaFile(path: string): Promise<BubbleMeta> {
  return parseMeta(parseJson(await readFile(path, 'utf8'), `${path} is not valid JSON`));
}

export async function writeSnapshot(meta: BubbleMeta, path: string = SNAPSHOT_PATH): Promise<void> {
  await writeFile(path, serializeMeta(meta), 'utf8');
}

export interface InventoryFingerprint {
  extract: readonly InventoryType[];
  neverExtract: readonly InventoryType[];
}

/** sha256 hex over the snapshot bytes and the inventory (including each type's redacted fields). */
export function fingerprint(
  snapshotBytes: Uint8Array,
  inventory: InventoryFingerprint = { extract: EXTRACT_TYPES, neverExtract: NEVER_EXTRACT_TYPES }
): string {
  return createHash('sha256')
    .update(snapshotBytes)
    .update('\n')
    .update(
      JSON.stringify({
        EXTRACT_TYPES: inventory.extract,
        NEVER_EXTRACT_TYPES: inventory.neverExtract,
      })
    )
    .digest('hex');
}

/** What a run is bound to: the reviewed snapshot file and the extraction inventory, as one hash. */
export async function snapshotHash(path: string = SNAPSHOT_PATH): Promise<string> {
  return fingerprint(await readFile(path));
}
