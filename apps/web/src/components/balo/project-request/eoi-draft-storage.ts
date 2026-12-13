/**
 * BAL-706 — the EOI draft's sessionStorage record. A calendar connect leaves the page for OAuth,
 * so the pitch is kept per request and restored on return. Every call is a no-op when storage is
 * missing or full (Safari private mode, a quota error).
 */

interface EoiDraftRecord {
  readonly html: string;
  /** The "Before you send" steps were shown while this draft was being written. */
  readonly bookableFlow: boolean;
}

/** Keyed by viewer as well as request: sessionStorage is per tab, and a tab can change user. */
function storageKey(userId: string, requestId: string): string {
  return `balo.eoi-draft.v2.${userId}.${requestId}`;
}

function getStorage(): Storage | null {
  try {
    return globalThis.sessionStorage ?? null;
  } catch {
    return null;
  }
}

function isDraftRecord(value: unknown): value is EoiDraftRecord {
  if (typeof value !== 'object' || value === null) return false;
  const record = value as Record<string, unknown>;
  return typeof record.html === 'string' && typeof record.bookableFlow === 'boolean';
}

export function readEoiDraft(userId: string, requestId: string): EoiDraftRecord | null {
  try {
    const raw = getStorage()?.getItem(storageKey(userId, requestId));
    if (raw === null || raw === undefined) return null;
    const parsed: unknown = JSON.parse(raw);
    return isDraftRecord(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

/** Saves the draft, keeping the stored `bookableFlow`. Returns whether the write succeeded. */
export function writeEoiDraft(userId: string, requestId: string, html: string): boolean {
  try {
    const storage = getStorage();
    if (storage === null) return false;
    const bookableFlow = readEoiDraft(userId, requestId)?.bookableFlow ?? false;
    storage.setItem(storageKey(userId, requestId), JSON.stringify({ html, bookableFlow }));
    return true;
  } catch {
    return false;
  }
}

/** Records that the steps block was shown, so the eventual send can report it. */
export function markEoiBookableFlow(userId: string, requestId: string): void {
  try {
    const storage = getStorage();
    if (storage === null) return;
    const html = readEoiDraft(userId, requestId)?.html ?? '';
    storage.setItem(storageKey(userId, requestId), JSON.stringify({ html, bookableFlow: true }));
  } catch {
    // Storage is best-effort: a failed write only loses the analytics flag.
  }
}

export function clearEoiDraft(userId: string, requestId: string): void {
  try {
    getStorage()?.removeItem(storageKey(userId, requestId));
  } catch {
    // Nothing to clear when storage is unavailable.
  }
}
