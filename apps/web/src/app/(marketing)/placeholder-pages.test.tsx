import { describe, it, expect } from 'vitest';
import { isPublicRoute } from '@/lib/auth/route-config';

describe('marketing pages are public', () => {
  it.each(['/how-it-works', '/for-experts', '/pricing', '/contact'])(
    '%s is reachable signed out',
    (path) => {
      expect(isPublicRoute(path)).toBe(true);
    }
  );
});
