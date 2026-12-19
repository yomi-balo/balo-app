const CDN_URL = process.env.NEXT_PUBLIC_CDN_URL;

export type AvatarSize = 'thumbnail' | 'profile' | 'card';

const SIZE_PARAMS: Record<AvatarSize, string> = {
  thumbnail: 'width=200,height=200,fit=cover,gravity=face,zoom=0.3,quality=80',
  profile: 'width=600,height=600,fit=cover,gravity=face,zoom=0.3,quality=85',
  // Exactly 5:4, the grid card's photo box (aspect-[5/4]). 1080 wide covers ~358px at 3x density.
  card: 'width=1080,height=864,fit=cover,gravity=face,zoom=0.3,quality=85',
};

export function getAvatarUrl(avatarKeyOrUrl: string | null, size: AvatarSize): string | null {
  if (!avatarKeyOrUrl) return null;
  // Legacy full URLs (existing uploads, OAuth provider URLs)
  if (avatarKeyOrUrl.startsWith('http')) return avatarKeyOrUrl;
  // R2 key → Cloudflare Image Resizing transform URL
  if (!CDN_URL) return null;
  return `${CDN_URL}/cdn-cgi/image/${SIZE_PARAMS[size]}/${avatarKeyOrUrl}`;
}
