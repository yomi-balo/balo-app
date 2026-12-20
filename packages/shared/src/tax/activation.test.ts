import { describe, expect, it } from 'vitest';

import { entityActivationBlockers } from './activation';

const complete = {
  legalName: 'Balo IE Ltd',
  taxNumber: 'IE1234567T',
  address: '1 Main St, Dublin',
};

describe('entityActivationBlockers', () => {
  it('returns no blockers for a complete entity with every rate set', () => {
    expect(entityActivationBlockers(complete, [{ rateBps: 2300 }, { rateBps: 0 }])).toEqual([]);
  });

  it('blocks on null, undefined and whitespace-only details', () => {
    expect(
      entityActivationBlockers({ legalName: null, taxNumber: '   ', address: undefined }, [])
    ).toEqual(['legal_name', 'tax_number', 'address']);
  });

  it('blocks when any rule has no rate, and a zero rate does not block', () => {
    expect(entityActivationBlockers(complete, [{ rateBps: 0 }, { rateBps: null }])).toEqual([
      'rule_rate_not_set',
    ]);
    expect(entityActivationBlockers(complete, [{ rateBps: 0 }])).toEqual([]);
  });

  it('reports every blocker together, in a stable order', () => {
    expect(
      entityActivationBlockers({ legalName: '', taxNumber: '', address: '' }, [{ rateBps: null }])
    ).toEqual(['legal_name', 'tax_number', 'address', 'rule_rate_not_set']);
  });
});
