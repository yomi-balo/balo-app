import { describe, expect, it } from 'vitest';

import { taxIdStateFor } from './tax-id-state';

describe('taxIdStateFor', () => {
  it('reads a missing tax id as missing', () => {
    expect(taxIdStateFor(null)).toBe('missing');
    expect(taxIdStateFor(undefined)).toBe('missing');
  });

  it('reads a blank or whitespace-only tax id as missing', () => {
    expect(taxIdStateFor('')).toBe('missing');
    expect(taxIdStateFor('  ')).toBe('missing');
    expect(taxIdStateFor('\t\n')).toBe('missing');
  });

  it('reads any non-blank tax id as valid', () => {
    expect(taxIdStateFor('123')).toBe('valid');
    expect(taxIdStateFor(' 12 345 678 901 ')).toBe('valid');
  });
});
