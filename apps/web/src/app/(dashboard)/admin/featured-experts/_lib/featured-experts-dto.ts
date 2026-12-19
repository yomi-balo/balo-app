import type { HomeFeaturedExpert, HomeFeaturingSearchResult } from '@balo/db';
import { getAvatarUrl } from '@/lib/storage/avatar-url';
import type { FeaturedExpertDto, FeaturingSearchResultDto } from './featured-experts-types';

export function displayName(
  firstName: string | null,
  lastName: string | null,
  username: string
): string {
  const name = [firstName, lastName].filter((part) => part !== null && part !== '').join(' ');
  return name === '' ? username : name;
}

export function toSearchResultDto(row: HomeFeaturingSearchResult): FeaturingSearchResultDto {
  return {
    expertProfileId: row.expertProfileId,
    username: row.username,
    name: displayName(row.firstName, row.lastName, row.username),
    headline: row.headline,
    countryCode: row.countryCode,
    avatarUrl: getAvatarUrl(row.avatarUrl, 'thumbnail'),
  };
}

export function toFeaturedExpertDto(row: HomeFeaturedExpert): FeaturedExpertDto {
  return { ...toSearchResultDto(row), isPublic: row.isPublic };
}
