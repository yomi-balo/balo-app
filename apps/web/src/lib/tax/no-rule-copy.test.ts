import { describe, it, expect } from 'vitest';
import {
  describeNoRule,
  isRuleGap,
  type NoRuleCopyContext,
  type NoRuleCopyReason,
} from './no-rule-copy';

const AU_DOMESTIC: NoRuleCopyContext = {
  entityCode: 'AU',
  clientScope: 'domestic',
  countryCode: 'AU',
};

const CASES: [NoRuleCopyReason, NoRuleCopyContext, string][] = [
  ['rule_disabled', AU_DOMESTIC, "Balo AU's rule for clients in Australia is switched off"],
  ['rate_not_set', AU_DOMESTIC, "Balo AU's rule for clients in Australia has no rate yet"],
  [
    'rule_disabled',
    { entityCode: 'IE', clientScope: 'foreign', countryCode: 'US' },
    "Balo IE's rule for clients outside the EU is switched off",
  ],
  ['no_matching_rule', AU_DOMESTIC, 'No Balo AU rule covers this client'],
  [
    'entity_inactive',
    { entityCode: 'IE', clientScope: null, countryCode: 'DE' },
    'Balo IE is switched off',
  ],
  [
    'no_route',
    { entityCode: null, clientScope: null, countryCode: 'ZA' },
    'No billing company covers ZA',
  ],
  [
    'unknown_country',
    { entityCode: null, clientScope: null, countryCode: null },
    "The billing country isn't recognised",
  ],
  [
    'no_billing_details',
    { entityCode: null, clientScope: null, countryCode: null },
    'No billing details are on file',
  ],
];

describe('describeNoRule', () => {
  it.each(CASES)('%s → %s', (reason, ctx, expected) => {
    expect(describeNoRule(reason, ctx)).toBe(expected);
  });

  it.each<[NoRuleCopyReason, boolean]>([
    ['rule_disabled', true],
    ['rate_not_set', true],
    ['no_matching_rule', true],
    ['entity_inactive', true],
    ['no_route', true],
    ['unknown_country', false],
    ['no_billing_details', false],
  ])('isRuleGap(%s) is %s', (reason, expected) => {
    expect(isRuleGap(reason)).toBe(expected);
  });

  it('falls back to generic wording when the entity or scope is unknown', () => {
    const ctx: NoRuleCopyContext = { entityCode: null, clientScope: null, countryCode: null };
    expect(describeNoRule('rule_disabled', ctx)).toBe(
      "The billing company's rule for this kind of client is switched off"
    );
    expect(describeNoRule('no_route', ctx)).toBe('No billing company covers this country');
  });
});
