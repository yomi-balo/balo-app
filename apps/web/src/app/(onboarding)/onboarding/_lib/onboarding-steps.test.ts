import { describe, it, expect } from 'vitest';
import { buildOnboardingSteps, parseOnboardingBranch } from './onboarding-steps';

describe('buildOnboardingSteps', () => {
  it.each([
    [false, 'client', ['welcome', 'timezone', 'intent', 'company']],
    [true, 'client', ['name', 'welcome', 'timezone', 'intent', 'company']],
    [false, 'expert', ['welcome', 'timezone', 'intent', 'consulting', 'agency_setup']],
    [true, 'expert', ['name', 'welcome', 'timezone', 'intent', 'consulting', 'agency_setup']],
  ] as const)('needsNameStep=%s branch=%s', (needsNameStep, branch, expected) => {
    expect(buildOnboardingSteps({ needsNameStep, branch })).toEqual(expected);
  });

  it('derives the totals the progress bar shows: 4/5 client, 5/6 expert', () => {
    const total = (needsNameStep: boolean, branch: 'client' | 'expert'): number =>
      buildOnboardingSteps({ needsNameStep, branch }).length;
    expect([total(false, 'client'), total(true, 'client')]).toEqual([4, 5]);
    expect([total(false, 'expert'), total(true, 'expert')]).toEqual([5, 6]);
  });

  it('numbers the consulting question 4 and the set-up 5 with no name step', () => {
    const steps = buildOnboardingSteps({ needsNameStep: false, branch: 'expert' });
    expect(steps.indexOf('consulting') + 1).toBe(4);
    expect(steps.indexOf('agency_setup') + 1).toBe(5);
  });
});

describe('parseOnboardingBranch', () => {
  it('returns expert only on an exact match', () => {
    expect(parseOnboardingBranch('expert')).toBe('expert');
  });

  it.each([null, '', 'client', 'Expert', 'expert ', 'agency'])('treats %j as client', (raw) => {
    expect(parseOnboardingBranch(raw)).toBe('client');
  });
});
