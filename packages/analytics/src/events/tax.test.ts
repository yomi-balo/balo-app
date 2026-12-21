import { describe, it, expect } from 'vitest';
import { TAX_SERVER_EVENTS } from './tax';

describe('TAX_SERVER_EVENTS (BAL-714)', () => {
  it('has exactly the expected keys', () => {
    expect(Object.keys(TAX_SERVER_EVENTS)).toEqual(['TAX_DOCUMENT_ISSUED']);
  });

  it('maps the constant to its exact event name', () => {
    expect(TAX_SERVER_EVENTS.TAX_DOCUMENT_ISSUED).toBe('tax_document_issued');
  });

  it('uses the snake_case naming convention', () => {
    for (const value of Object.values(TAX_SERVER_EVENTS)) {
      expect(value).toMatch(/^[a-z]+(_[a-z]+)*$/);
    }
  });
});
