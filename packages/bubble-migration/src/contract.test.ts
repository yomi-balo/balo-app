import { describe, expect, it } from 'vitest';
import { ExtractError, safeErrorText } from './contract';

describe('safeErrorText', () => {
  it('prints the message of an ExtractError', () => {
    expect(safeErrorText(new ExtractError('user: paging stalled'))).toBe('user: paging stalled');
  });

  it('prints only the name and code of a foreign error', () => {
    const error = { name: 'PostgresError', code: '22P02', message: 'invalid input: "SENTINEL"' };
    expect(safeErrorText(error)).toBe('unexpected PostgresError 22P02');
  });

  it('prints only the name when there is no code', () => {
    const error = new TypeError('SENTINEL');
    expect(safeErrorText(error)).toBe('unexpected TypeError');
  });

  it('handles non-object throws', () => {
    expect(safeErrorText('SENTINEL')).toBe('unexpected error');
    expect(safeErrorText(null)).toBe('unexpected error');
  });

  it('falls back to a generic label for an object without a name', () => {
    expect(safeErrorText({ message: 'SENTINEL' })).toBe('unexpected error');
  });
});
