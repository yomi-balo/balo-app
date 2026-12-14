import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('server-only', () => ({}));

const { mockSend, mockGetSignedUrl, mockWarn } = vi.hoisted(() => ({
  mockSend: vi.fn(),
  mockGetSignedUrl: vi.fn(),
  mockWarn: vi.fn(),
}));

vi.mock('@/lib/storage/r2', () => ({
  r2Client: { send: mockSend },
  R2_BUCKET: 'test-bucket',
}));

vi.mock('@aws-sdk/client-s3', () => {
  class Command {
    input: Record<string, unknown>;
    constructor(input: Record<string, unknown>) {
      this.input = input;
    }
  }
  return { PutObjectCommand: Command, DeleteObjectCommand: Command };
});

vi.mock('@aws-sdk/s3-request-presigner', () => ({
  getSignedUrl: mockGetSignedUrl,
}));

vi.mock('@/lib/logging', () => ({
  log: { info: vi.fn(), warn: mockWarn, error: vi.fn() },
}));

import { createPresignedAvatarUpload, deleteAvatarFromR2 } from './avatar';

const USER_ID = '6f1c1d3e-2b9a-4c55-9a1e-0d6f2f1b7c11';
const KEY_PATTERN = new RegExp(String.raw`^avatars/${USER_ID}/[0-9a-f-]{36}\.webp$`);

describe('createPresignedAvatarUpload', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetSignedUrl.mockResolvedValue('https://r2.example/signed');
  });

  it('presigns a PUT for a new webp key under the user, with a 60 s expiry', async () => {
    const result = await createPresignedAvatarUpload(USER_ID, 'image/png');

    expect(result.presignedUrl).toBe('https://r2.example/signed');
    expect(result.key).toMatch(KEY_PATTERN);
    const [, command, options] = mockGetSignedUrl.mock.calls[0] ?? [];
    expect((command as { input: Record<string, unknown> }).input).toEqual({
      Bucket: 'test-bucket',
      Key: result.key,
      ContentType: 'image/png',
    });
    expect(options).toEqual({ expiresIn: 60 });
  });

  it('gives each upload a fresh key', async () => {
    const first = await createPresignedAvatarUpload(USER_ID, 'image/webp');
    const second = await createPresignedAvatarUpload(USER_ID, 'image/webp');

    expect(first.key).not.toBe(second.key);
  });

  it('rejects a content type that is not an allowed image, without presigning', async () => {
    await expect(createPresignedAvatarUpload(USER_ID, 'image/gif')).rejects.toThrow(
      'Invalid content type: image/gif'
    );
    expect(mockGetSignedUrl).not.toHaveBeenCalled();
  });
});

describe('deleteAvatarFromR2', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockSend.mockResolvedValue({});
  });

  it('deletes an avatars/ key from the configured bucket', async () => {
    await deleteAvatarFromR2(`avatars/${USER_ID}/old.webp`);

    expect(mockSend).toHaveBeenCalledTimes(1);
    const [command] = mockSend.mock.calls[0] ?? [];
    expect((command as { input: Record<string, unknown> }).input).toEqual({
      Bucket: 'test-bucket',
      Key: `avatars/${USER_ID}/old.webp`,
    });
  });

  it('sends nothing for a value outside avatars/, such as an external URL', async () => {
    await deleteAvatarFromR2('https://workoscdn.com/images/v1/abc');

    expect(mockSend).not.toHaveBeenCalled();
  });

  it('logs a warning and does not throw when the delete fails', async () => {
    mockSend.mockRejectedValue(new Error('R2 down'));

    await expect(deleteAvatarFromR2(`avatars/${USER_ID}/old.webp`)).resolves.toBeUndefined();
    expect(mockWarn).toHaveBeenCalledWith('Failed to delete old avatar from R2', {
      key: `avatars/${USER_ID}/old.webp`,
      error: 'R2 down',
    });
  });
});
