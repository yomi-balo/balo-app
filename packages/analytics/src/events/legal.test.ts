import { describe, expect, it } from 'vitest';
import { LEGAL_EVENTS } from './legal';

describe('LEGAL_EVENTS', () => {
  it('has exactly the expected keys', () => {
    expect(Object.keys(LEGAL_EVENTS).sort((a, b) => a.localeCompare(b))).toEqual([
      'LEGAL_DOCUMENT_OPENED',
      'LEGAL_PDF_DOWNLOADED',
    ]);
  });

  it('maps each constant to its exact value', () => {
    expect(LEGAL_EVENTS.LEGAL_PDF_DOWNLOADED).toBe('legal_pdf_downloaded');
    expect(LEGAL_EVENTS.LEGAL_DOCUMENT_OPENED).toBe('legal_document_opened');
  });

  it('prefixes every value with legal_', () => {
    for (const value of Object.values(LEGAL_EVENTS)) {
      expect(value).toMatch(/^legal_[a-z]+(_[a-z]+)*$/);
    }
  });
});
