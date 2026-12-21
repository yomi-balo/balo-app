import { describe, it, expect } from 'vitest';
import { splitDocumentsBySharing } from './document-sharing';

const DOCS = [{ r2Key: 'a' }, { r2Key: 'b' }, { r2Key: 'c' }];

describe('splitDocumentsBySharing', () => {
  it('treats every document as private when no key is shared', () => {
    expect(splitDocumentsBySharing(DOCS, [])).toEqual({ shared: [], privateCount: 3 });
  });

  it('keeps only the shared documents, in document order, not key order', () => {
    expect(splitDocumentsBySharing(DOCS, ['c', 'a'])).toEqual({
      shared: [{ r2Key: 'a' }, { r2Key: 'c' }],
      privateCount: 1,
    });
  });

  it('ignores a shared key that matches no document', () => {
    expect(splitDocumentsBySharing(DOCS, ['zzz', 'b'])).toEqual({
      shared: [{ r2Key: 'b' }],
      privateCount: 2,
    });
  });

  it('shares everything when every key is named', () => {
    expect(splitDocumentsBySharing(DOCS, ['a', 'b', 'c'])).toEqual({
      shared: DOCS,
      privateCount: 0,
    });
  });

  it('keeps the full shape of a shared document and handles no documents', () => {
    const rich = [{ r2Key: 'a', fileName: 'x.pdf' }];
    expect(splitDocumentsBySharing(rich, ['a']).shared[0]).toBe(rich[0]);
    expect(splitDocumentsBySharing([], ['a'])).toEqual({ shared: [], privateCount: 0 });
  });
});
