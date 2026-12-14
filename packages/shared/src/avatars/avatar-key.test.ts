import { describe, expect, it } from 'vitest';
import { AVATAR_KEY_PREFIX, buildAvatarKey } from './avatar-key';

const USER_ID = '6f1c2a4e-8b3d-4e5f-9a7b-1c2d3e4f5a6b';

describe('buildAvatarKey', () => {
  it('builds avatars/{userId}/{uuid}.webp', () => {
    expect(buildAvatarKey(USER_ID)).toMatch(
      /^avatars\/6f1c2a4e-8b3d-4e5f-9a7b-1c2d3e4f5a6b\/[0-9a-f-]{36}\.webp$/
    );
  });

  it('starts with the prefix the deleter guards on', () => {
    expect(buildAvatarKey(USER_ID).startsWith(AVATAR_KEY_PREFIX)).toBe(true);
  });

  it('mints a new object key on every call', () => {
    expect(buildAvatarKey(USER_ID)).not.toBe(buildAvatarKey(USER_ID));
  });
});
