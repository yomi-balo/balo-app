import { describe, it, expect } from 'vitest';
import { ADMIN_SECTION_ORDER, resolveActiveAdminSection } from './admin-sections';

describe('ADMIN_SECTION_ORDER', () => {
  it('is the design-reference order: Home, Requests, Applications, Lookup, Config & catalogue, Home page experts, Capture health, Staff access', () => {
    expect(ADMIN_SECTION_ORDER.map((s) => s.key)).toEqual([
      'home',
      'requests',
      'applications',
      'lookup',
      'catalogue',
      'featured-experts',
      'health',
      'staff-access',
    ]);
    expect(ADMIN_SECTION_ORDER.map((s) => s.label)).toEqual([
      'Home',
      'Requests',
      'Applications',
      'Lookup',
      'Config & catalogue',
      'Home page experts',
      'Capture health',
      'Staff access',
    ]);
  });

  it('every row has the expected href', () => {
    expect(ADMIN_SECTION_ORDER.map((s) => s.href)).toEqual([
      '/admin',
      '/admin/requests',
      '/admin/applications',
      '/admin/lookup',
      '/admin/catalogue',
      '/admin/featured-experts',
      '/admin/health/capture',
      '/admin/staff-access',
    ]);
  });

  it('key set has no duplicates', () => {
    expect(new Set(ADMIN_SECTION_ORDER.map((s) => s.key)).size).toBe(ADMIN_SECTION_ORDER.length);
  });
});

describe('resolveActiveAdminSection', () => {
  it.each([
    ['/admin', 'home'],
    ['/admin/catalogue', 'catalogue'],
    ['/admin/catalogue/deep', 'catalogue'],
    ['/admin/config/tax', 'catalogue'],
    ['/admin/requests', 'requests'],
    ['/admin/requests/new', 'requests'],
    ['/admin/applications', 'applications'],
    ['/admin/applications/0000-1111-2222-3333', 'applications'],
    ['/admin/lookup', 'lookup'],
    ['/admin/featured-experts', 'featured-experts'],
    ['/admin/health/capture', 'health'],
    ['/admin/staff-access', 'staff-access'],
  ] as const)('%s → %s', (pathname, expected) => {
    expect(resolveActiveAdminSection(pathname)).toBe(expected);
  });

  it.each([
    ['/admin/other', null],
    ['/settings/admin', null],
    ['/admin/__proto__', null],
    ['/admin/constructor', null],
    ['/', null],
    ['', null],
    ['/dashboard', null],
  ] as const)('%s → %s', (pathname, expected) => {
    expect(resolveActiveAdminSection(pathname)).toBe(expected);
  });
});
