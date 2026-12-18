import { describe, expect, it, vi, beforeEach } from 'vitest';

const { mockHeaders, mockWarn } = vi.hoisted(() => ({
  mockHeaders: vi.fn(),
  mockWarn: vi.fn(),
}));

vi.mock('server-only', () => ({}));
vi.mock('next/headers', () => ({ headers: mockHeaders }));
vi.mock('@/lib/logging', () => ({ log: { warn: mockWarn, error: vi.fn(), info: vi.fn() } }));

import { resolveVisitorBucket } from './resolve-visitor-bucket';

const withCountry = (country: string | null): Headers => {
  const requestHeaders = new Headers();
  if (country !== null) requestHeaders.set('x-vercel-ip-country', country);
  return requestHeaders;
};

beforeEach(() => {
  vi.clearAllMocks();
});

describe('resolveVisitorBucket', () => {
  it.each([
    ['AU', 'au'],
    ['us', 'us'],
    ['GB', 'gb'],
  ])("maps the visitor's country %s to the %s bucket", async (country, bucket) => {
    mockHeaders.mockResolvedValue(withCountry(country));
    await expect(resolveVisitorBucket()).resolves.toBe(bucket);
    expect(mockWarn).not.toHaveBeenCalled();
  });

  it.each(['FR', 'ZZ', ''])(
    'falls to the default bucket for a country with no bucket (%j)',
    async (country) => {
      mockHeaders.mockResolvedValue(withCountry(country));
      await expect(resolveVisitorBucket()).resolves.toBe('xx');
    }
  );

  it('falls to the default bucket when the header is absent (local dev, tests)', async () => {
    mockHeaders.mockResolvedValue(withCountry(null));
    await expect(resolveVisitorBucket()).resolves.toBe('xx');
    expect(mockWarn).not.toHaveBeenCalled();
  });

  it('fails open to the default bucket and warns when the header read rejects', async () => {
    mockHeaders.mockRejectedValue(new Error('outside a request scope'));
    await expect(resolveVisitorBucket()).resolves.toBe('xx');
    expect(mockWarn).toHaveBeenCalledWith(
      'Marketing home country read failed; picking experts without a country',
      { error: 'outside a request scope' }
    );
  });

  it('stringifies a non-Error rejection', async () => {
    mockHeaders.mockRejectedValue('boom');
    await expect(resolveVisitorBucket()).resolves.toBe('xx');
    expect(mockWarn).toHaveBeenCalledWith(expect.any(String), { error: 'boom' });
  });
});
