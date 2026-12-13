import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

const mockInternalApiFetch = vi.fn();
vi.mock('@/lib/api/internal-api', () => ({
  internalApiFetch: (...args: unknown[]) => mockInternalApiFetch(...args),
}));

import { disconnectAllCalendars, disconnectAllCalendarsNow } from './calendar-disconnect';

describe('disconnectAllCalendars', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockInternalApiFetch.mockResolvedValue({ success: true });
  });

  it('posts the profile id and request key to the disconnect route with the calendar-api service tag', async () => {
    await disconnectAllCalendars('profile-1', '550e8400-e29b-41d4-a716-446655440009');

    expect(mockInternalApiFetch).toHaveBeenCalledTimes(1);
    const [path, options, service] = mockInternalApiFetch.mock.calls[0] as [
      string,
      { method: string; body: string },
      string,
    ];
    expect(path).toBe('/api/calendar/disconnect');
    expect(options.method).toBe('POST');
    expect(service).toBe('calendar-api');
  });

  it('sends no provider, so every connection is disconnected, and names the request', async () => {
    await disconnectAllCalendars('profile-1', '550e8400-e29b-41d4-a716-446655440009');

    const options = mockInternalApiFetch.mock.calls[0]?.[1] as { body: string };
    expect(JSON.parse(options.body)).toEqual({
      expertProfileId: 'profile-1',
      requestKey: '550e8400-e29b-41d4-a716-446655440009',
    });
  });

  it('propagates a failure to the caller', async () => {
    mockInternalApiFetch.mockRejectedValue(new Error('Failed to disconnect calendar'));

    await expect(
      disconnectAllCalendars('profile-1', '550e8400-e29b-41d4-a716-446655440009')
    ).rejects.toThrow('Failed to disconnect calendar');
  });
});

describe('disconnectAllCalendarsNow', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockInternalApiFetch.mockResolvedValue({ success: true });
  });

  it('asks the disconnect route to wait, with no provider and no request key', async () => {
    await disconnectAllCalendarsNow('profile-1');

    expect(mockInternalApiFetch).toHaveBeenCalledTimes(1);
    const [path, options, service] = mockInternalApiFetch.mock.calls[0] as [
      string,
      { method: string; body: string },
      string,
    ];
    expect(path).toBe('/api/calendar/disconnect');
    expect(options.method).toBe('POST');
    expect(service).toBe('calendar-api');
    expect(JSON.parse(options.body)).toEqual({ expertProfileId: 'profile-1', wait: true });
  });

  it('propagates a failure to the caller', async () => {
    mockInternalApiFetch.mockRejectedValue(new Error('Failed to disconnect calendar'));

    await expect(disconnectAllCalendarsNow('profile-1')).rejects.toThrow(
      'Failed to disconnect calendar'
    );
  });
});
