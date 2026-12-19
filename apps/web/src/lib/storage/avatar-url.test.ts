import { afterEach, describe, expect, it, vi } from 'vitest';

describe('getAvatarUrl', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('builds a wide transform URL for the card size from an R2 key', async () => {
    vi.resetModules();
    vi.stubEnv('NEXT_PUBLIC_CDN_URL', 'https://cdn.example.test');
    const { getAvatarUrl } = await import('./avatar-url');
    expect(getAvatarUrl('avatars/a/b.webp', 'card')).toBe(
      'https://cdn.example.test/cdn-cgi/image/width=1080,height=864,fit=cover,gravity=face,zoom=0.3,quality=85/avatars/a/b.webp'
    );
  });

  it('passes full URLs through untouched', async () => {
    vi.resetModules();
    const { getAvatarUrl } = await import('./avatar-url');
    expect(getAvatarUrl('https://x.test/a.jpg', 'card')).toBe('https://x.test/a.jpg');
  });
});
