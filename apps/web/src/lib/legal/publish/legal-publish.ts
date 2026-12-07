import type { LegalVersionEntry } from '../legal-catalog';

export type PublishPlan =
  | { kind: 'up_to_date' }
  | { kind: 'append'; entry: LegalVersionEntry }
  | { kind: 'refuse'; reason: string };

/**
 * What `legal:publish` does with a document's current version. A listed version is frozen: the
 * same hash is a no-op and a different hash is refused. An unlisted version is appended only when
 * it is later than the last listed one, so the list stays ascending.
 */
export function planLegalPublish(
  current: LegalVersionEntry,
  listed: readonly LegalVersionEntry[],
  sourceModule: string
): PublishPlan {
  const existing = listed.find((entry) => entry.version === current.version);
  if (existing) {
    return existing.sha256 === current.sha256
      ? { kind: 'up_to_date' }
      : {
          kind: 'refuse',
          reason: `Version ${current.version} is already published and an edit changed the text: set a new version in apps/web/src/lib/legal/${sourceModule}. A listed entry and its PDF are never rewritten.`,
        };
  }
  const last = listed.at(-1);
  if (last && current.version <= last.version) {
    return {
      kind: 'refuse',
      reason: `Version ${current.version} is not later than the last published version ${last.version}: set a new version in apps/web/src/lib/legal/${sourceModule} to a later date.`,
    };
  }
  return { kind: 'append', entry: current };
}
