import { describe, expect, it } from 'vitest';
import { LEGAL_DOCUMENTS } from '../legal-documents';
import { renderLegalMarkdown } from '../legal-markdown';

describe('generated legal Markdown', () => {
  it.each(LEGAL_DOCUMENTS)(
    '$key is up to date with $sourceModule (run `pnpm --filter web legal:publish` to refresh)',
    async (doc) => {
      await expect(renderLegalMarkdown(doc)).toMatchFileSnapshot(
        `../../../../../../${doc.markdownPath}`
      );
    }
  );
});
