import { describe, expect, it } from 'vitest';
import { planLegalPublish } from './legal-publish';

const V1 = { version: '2025-07-23', sha256: 'aaa' };
const V2 = { version: '2026-03-01', sha256: 'bbb' };
const SOURCE = 'user-terms.ts';

describe('planLegalPublish', () => {
  it('appends the first version to an empty list', () => {
    expect(planLegalPublish(V1, [], SOURCE)).toEqual({ kind: 'append', entry: V1 });
  });

  it('appends a later version', () => {
    expect(planLegalPublish(V2, [V1], SOURCE)).toEqual({ kind: 'append', entry: V2 });
  });

  it('is up to date when the listed hash matches', () => {
    expect(planLegalPublish(V1, [V1], SOURCE)).toEqual({ kind: 'up_to_date' });
    expect(planLegalPublish(V1, [V1, V2], SOURCE)).toEqual({ kind: 'up_to_date' });
  });

  it('refuses a listed version whose text changed, naming the source module', () => {
    const plan = planLegalPublish({ ...V1, sha256: 'changed' }, [V1], SOURCE);
    expect(plan.kind).toBe('refuse');
    expect(plan.kind === 'refuse' && plan.reason).toContain(
      'set a new version in apps/web/src/lib/legal/user-terms.ts'
    );
  });

  it('refuses an unlisted version that is not later than the last one', () => {
    const plan = planLegalPublish({ version: '2025-12-01', sha256: 'ccc' }, [V1, V2], SOURCE);
    expect(plan.kind).toBe('refuse');
    expect(plan.kind === 'refuse' && plan.reason).toContain('not later than');
    expect(plan.kind === 'refuse' && plan.reason).toContain('user-terms.ts');
  });
});
