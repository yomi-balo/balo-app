import { describe, expect, it } from 'vitest';

import {
  BILLING_CONFIG_AUDIT_ACTION_PREFIX,
  BILLING_CONFIG_AUDIT_ACTIONS,
  BILLING_ENTITY_HOME,
  BILLING_ENTITY_CODES,
} from './vocabulary';

describe('tax vocabulary', () => {
  it('prefixes every audit action so Recent changes can filter on the prefix', () => {
    for (const action of Object.values(BILLING_CONFIG_AUDIT_ACTIONS)) {
      expect(action.startsWith(BILLING_CONFIG_AUDIT_ACTION_PREFIX)).toBe(true);
    }
    expect(new Set(Object.values(BILLING_CONFIG_AUDIT_ACTIONS)).size).toBe(5);
  });

  it('defines a home for every billing entity', () => {
    for (const code of BILLING_ENTITY_CODES) {
      expect(BILLING_ENTITY_HOME[code].countryCode).toBe(code);
    }
    expect(BILLING_ENTITY_HOME.IE.taxArea).toBe('EU');
    expect(BILLING_ENTITY_HOME.AU.taxArea).toBe('AU');
    expect(BILLING_ENTITY_HOME.AU.timeZone).toBe('Australia/Sydney');
    expect(BILLING_ENTITY_HOME.IE.timeZone).toBe('Europe/Dublin');
  });
});
