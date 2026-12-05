import { existsSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { legalPdfFileName, legalVersions } from '../legal-catalog';
import { LEGAL_DOCUMENTS } from '../legal-documents';
import { legalDocumentFingerprint } from '../legal-fingerprint';
import { renderLegalPdfToBuffer } from '../pdf/legal-pdf-document';
import { planLegalPublish } from './legal-publish';

const LEGAL_DIR = fileURLToPath(new URL('../', import.meta.url));
const PDF_DIR = fileURLToPath(new URL('../../../../public/legal/', import.meta.url));

/** Run only by `pnpm --filter web legal:publish`; CI skips it. */
describe.runIf(process.env.LEGAL_PUBLISH === '1')('publish the legal documents', () => {
  it.each(LEGAL_DOCUMENTS)(
    'freezes the current $key version when it is not yet listed',
    async (doc) => {
      const listed = legalVersions(doc.key);
      const plan = planLegalPublish(
        { version: doc.version, sha256: legalDocumentFingerprint(doc) },
        listed,
        doc.sourceModule
      );
      if (plan.kind === 'refuse') {
        expect.fail(plan.reason);
      }
      if (plan.kind === 'up_to_date') {
        return;
      }
      const pdfPath = `${PDF_DIR}${legalPdfFileName(doc.key, plan.entry.version)}`;
      expect(existsSync(pdfPath)).toBe(false);
      writeFileSync(pdfPath, await renderLegalPdfToBuffer(doc), { flag: 'wx' });
      writeFileSync(
        `${LEGAL_DIR}${doc.versionsFile}`,
        `${JSON.stringify([...listed, plan.entry], null, 2)}\n`
      );
    }
  );
});
