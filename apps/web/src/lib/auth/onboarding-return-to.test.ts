import { describe, it, expect } from 'vitest';
import {
  buildOnboardingUrl,
  hasPendingApplyIntent,
  onboardingUrlFor,
  PENDING_APPLY_PATH,
  resolveOnboardingReturnTo,
} from './onboarding-return-to';

const REQUEST_ID = '11111111-1111-4111-8111-111111111111';
const REL_ID = '22222222-2222-4222-8222-222222222222';
const CONTACT_PATH = `/projects/${REQUEST_ID}/proposal/${REL_ID}?accept=1&from=contact`;
const STANDING_PATH = `/shared/proposals/${'a1_-'.repeat(11)}?continue=accept`;

describe('buildOnboardingUrl', () => {
  it('appends the encoded returnTo when signing up from /expert/apply', () => {
    expect(buildOnboardingUrl('/expert/apply')).toBe('/onboarding?returnTo=%2Fexpert%2Fapply');
  });

  it('returns the plain path for every other origin (ordinary signup, unaffected)', () => {
    expect(buildOnboardingUrl('/')).toBe('/onboarding');
    expect(buildOnboardingUrl('/experts')).toBe('/onboarding');
    expect(buildOnboardingUrl('/experts/jane-doe')).toBe('/onboarding');
    expect(buildOnboardingUrl('/expert/apply/success')).toBe('/onboarding');
  });
});

describe('hasPendingApplyIntent', () => {
  it('is true only for an exact match against /expert/apply', () => {
    expect(hasPendingApplyIntent(PENDING_APPLY_PATH)).toBe(true);
    expect(hasPendingApplyIntent('/expert/apply')).toBe(true);
  });

  it('is false for null, undefined, or anything else — including a lookalike or trailing content', () => {
    expect(hasPendingApplyIntent(null)).toBe(false);
    expect(hasPendingApplyIntent(undefined)).toBe(false);
    expect(hasPendingApplyIntent('')).toBe(false);
    expect(hasPendingApplyIntent('/expert/apply/')).toBe(false);
    expect(hasPendingApplyIntent('/expert/apply?step=agency')).toBe(false);
    expect(hasPendingApplyIntent('https://evil.example/expert/apply')).toBe(false);
    expect(hasPendingApplyIntent('/dashboard')).toBe(false);
  });
});

describe('resolveOnboardingReturnTo', () => {
  it('carries the pending apply path', () => {
    expect(resolveOnboardingReturnTo('/expert/apply')).toBe('/expert/apply');
  });

  it('carries an exact contact landing path', () => {
    expect(resolveOnboardingReturnTo(CONTACT_PATH)).toBe(CONTACT_PATH);
  });

  it('carries an exact standing path on the shared proposal page', () => {
    expect(resolveOnboardingReturnTo(STANDING_PATH)).toBe(STANDING_PATH);
  });

  it('drops a malformed standing path', () => {
    expect(resolveOnboardingReturnTo(`${STANDING_PATH}&x=1`)).toBeNull();
    expect(resolveOnboardingReturnTo('/shared/proposals/short?continue=accept')).toBeNull();
    expect(
      resolveOnboardingReturnTo(`/shared/proposals/${'a'.repeat(40)}?continue=nope`)
    ).toBeNull();
    expect(
      resolveOnboardingReturnTo(`//evil.example/shared/proposals/${'a'.repeat(40)}?continue=accept`)
    ).toBeNull();
  });

  it('drops anything else', () => {
    expect(resolveOnboardingReturnTo(null)).toBeNull();
    expect(resolveOnboardingReturnTo(undefined)).toBeNull();
    expect(resolveOnboardingReturnTo('/dashboard')).toBeNull();
    expect(resolveOnboardingReturnTo('//evil.example')).toBeNull();
    expect(resolveOnboardingReturnTo(`${CONTACT_PATH}&x=1`)).toBeNull();
  });
});

describe('onboardingUrlFor', () => {
  it('is the plain path when nothing is carried', () => {
    expect(onboardingUrlFor(null)).toBe('/onboarding');
  });

  it('carries the pending apply path', () => {
    expect(onboardingUrlFor('/expert/apply')).toBe('/onboarding?returnTo=%2Fexpert%2Fapply');
  });

  it('carries a contact landing path, encoded', () => {
    expect(onboardingUrlFor(CONTACT_PATH)).toBe(
      `/onboarding?returnTo=${encodeURIComponent(CONTACT_PATH)}`
    );
  });

  it('carries a standing path, encoded', () => {
    expect(onboardingUrlFor(STANDING_PATH)).toBe(
      `/onboarding?returnTo=${encodeURIComponent(STANDING_PATH)}`
    );
  });

  it('drops an arbitrary path', () => {
    expect(onboardingUrlFor('/projects')).toBe('/onboarding');
    expect(onboardingUrlFor('https://evil.example')).toBe('/onboarding');
  });
});
