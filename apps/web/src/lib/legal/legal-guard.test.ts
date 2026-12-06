import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { legalPdfFileName, legalVersions } from './legal-catalog';
import { LEGAL_DOCUMENTS } from './legal-documents';
import { legalDocumentFingerprint } from './legal-fingerprint';

describe.each(LEGAL_DOCUMENTS)('$key version guard', (doc) => {
  const fix = `run \`pnpm --filter web legal:publish\`, or set a new version in apps/web/src/lib/legal/${doc.sourceModule} if wording changed`;
  const listed = legalVersions(doc.key);

  it('matches the listed fingerprint for the current version', () => {
    const entry = listed.find((e) => e.version === doc.version);
    expect(entry, `Version ${doc.version} is not listed: ${fix}`).toBeDefined();
    expect(
      entry?.sha256,
      `The text changed without a new version: set a new version in apps/web/src/lib/legal/${doc.sourceModule}, then ${fix}`
    ).toBe(legalDocumentFingerprint(doc));
  });

  it('ends with the current version', () => {
    expect(listed.at(-1)?.version, `Last listed version is not current: ${fix}`).toBe(doc.version);
  });

  it('has a committed PDF for every listed version', () => {
    for (const { version } of listed) {
      const file = fileURLToPath(
        new URL(`../../../public/legal/${legalPdfFileName(doc.key, version)}`, import.meta.url)
      );
      expect(existsSync(file), `Missing PDF for ${version}: ${fix}`).toBe(true);
    }
  });

  it('lists unique, ascending ISO dates', () => {
    const versions = listed.map((e) => e.version);
    for (const v of versions) {
      expect(v).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    }
    expect(versions).toEqual([...new Set(versions)].sort());
  });
});
