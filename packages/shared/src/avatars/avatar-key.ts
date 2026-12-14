/** Every uploaded avatar lives under this R2 prefix; anything outside it is not ours to delete. */
export const AVATAR_KEY_PREFIX = 'avatars/';

/**
 * The R2 key for a new avatar object: `avatars/{userId}/{uuid}.webp`. A fresh UUID per upload, so
 * a replacement never overwrites the object a cached CDN URL still points at.
 *
 * Shared because two writers produce avatar keys: the web upload flow (presigned PUT) and the
 * dev-only `apps/api/scripts/seed-expert-headshots.ts`. The confirm step's key pattern in
 * `confirm-avatar-upload.ts` must keep accepting what this builds.
 */
export function buildAvatarKey(userId: string): string {
  return `${AVATAR_KEY_PREFIX}${userId}/${crypto.randomUUID()}.webp`;
}
