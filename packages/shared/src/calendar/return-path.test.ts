import { describe, it, expect } from 'vitest';
import { calendarCallbackPath, isAllowedCalendarReturnPath } from './return-path';
import { EXPERT_CALENDAR_SETTINGS_PATH } from './settings-path';
import { calendarCallbackPath as fromBarrel } from './index';

const ID = '3f2b8c1e-5d4a-4b7e-9c3d-1a2b3c4d5e6f';

describe('isAllowedCalendarReturnPath', () => {
  it.each([`/projects/${ID}`, `/cases/${ID}`, `/projects/${ID.toUpperCase()}`])(
    'accepts %s',
    (value) => {
      expect(isAllowedCalendarReturnPath(value)).toBe(true);
    }
  );

  it.each([
    ['a protocol-relative url', '//evil.example.com'],
    ['a non-uuid segment', '/projects/abc'],
    ['a trailing slash', `/projects/${ID}/`],
    ['a query string', `/projects/${ID}?q=1`],
    ['a fragment', `/projects/${ID}#top`],
    ['an absolute url', `https://evil.example.com/projects/${ID}`],
    ['an encoded slash', `%2Fprojects%2F${ID}`],
    ['another route', `/dashboard`],
    ['a nested route', `/projects/${ID}/proposal`],
    ['an invalid uuid version', '/projects/3f2b8c1e-5d4a-0b7e-9c3d-1a2b3c4d5e6f'],
    ['an empty string', ''],
  ])('rejects %s', (_label, value) => {
    expect(isAllowedCalendarReturnPath(value)).toBe(false);
  });
});

describe('calendarCallbackPath', () => {
  it('appends params to an allowed return path with ?', () => {
    expect(
      calendarCallbackPath(`/projects/${ID}`, {
        calendar_connected: 'true',
        calendar_status: 'ACTIVE',
        calendar_provider: 'google',
      })
    ).toBe(
      `/projects/${ID}?calendar_connected=true&calendar_status=ACTIVE&calendar_provider=google`
    );
  });

  it('falls back to the settings path with & when returnTo is undefined', () => {
    expect(calendarCallbackPath(undefined, { calendar_error: 'x' })).toBe(
      `${EXPERT_CALENDAR_SETTINGS_PATH}&calendar_error=x`
    );
  });

  it('falls back to the settings path when returnTo is not allowed', () => {
    expect(calendarCallbackPath('//evil.example.com', { calendar_error: 'x' })).toBe(
      `${EXPERT_CALENDAR_SETTINGS_PATH}&calendar_error=x`
    );
  });

  it('encodes param values', () => {
    expect(calendarCallbackPath(`/cases/${ID}`, { calendar_error: 'a b&c' })).toBe(
      `/cases/${ID}?calendar_error=a+b%26c`
    );
  });

  it('keeps param insertion order', () => {
    const path = calendarCallbackPath(`/cases/${ID}`, { b: '1', a: '2' });
    expect(path).toBe(`/cases/${ID}?b=1&a=2`);
  });

  it('is re-exported from the calendar barrel', () => {
    expect(fromBarrel).toBe(calendarCallbackPath);
  });
});
