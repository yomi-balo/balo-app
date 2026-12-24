import { describe, it, expect } from 'vitest';
import {
  REQUEST_STARTER_SLOTS,
  SALESFORCE_SEED_REQUEST_STARTERS,
} from '@balo/shared/project-requests';
import { FALLBACK_DESCRIBE_STARTERS } from './describe-starters';

describe('FALLBACK_DESCRIBE_STARTERS', () => {
  it('is the seed four, unpinned, with fallback ids', () => {
    expect(FALLBACK_DESCRIBE_STARTERS).toHaveLength(REQUEST_STARTER_SLOTS);
    expect(FALLBACK_DESCRIBE_STARTERS.map((s) => s.label)).toEqual(
      SALESFORCE_SEED_REQUEST_STARTERS.map((s) => s.label)
    );
    for (const starter of FALLBACK_DESCRIBE_STARTERS) {
      expect(starter.id.startsWith('fallback-')).toBe(true);
      expect(starter.isPinned).toBe(false);
    }
  });

  it('has unique ids', () => {
    const ids = FALLBACK_DESCRIBE_STARTERS.map((s) => s.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
});
