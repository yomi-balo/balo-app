import 'server-only';

import { createHash } from 'node:crypto';
import type { LegalDocumentContent } from './legal-catalog';

/**
 * SHA-256 hex of a document's content: title, version, the Last Updated line, the preamble when
 * there is one, and every section with its intro and clause tree. Any wording or structure change
 * moves it, which is how `legal-guard.test.ts` notices an edit that was not published as a new
 * version. `sourceModule` and the registry metadata are not content and never enter the hash, so
 * a document without a preamble hashes exactly as it did before preambles existed.
 */
export function legalDocumentFingerprint(doc: LegalDocumentContent): string {
  return createHash('sha256')
    .update(
      JSON.stringify({
        title: doc.title,
        version: doc.version,
        lastUpdatedLine: doc.lastUpdatedLine,
        ...(doc.preamble ? { preamble: doc.preamble } : {}),
        sections: doc.sections,
      })
    )
    .digest('hex');
}
