import { describe, it, expect } from 'vitest';
import { displayName, toFeaturedExpertDto, toSearchResultDto } from './featured-experts-dto';

const ROW = {
  expertProfileId: 'p-1',
  username: 'dana-lee',
  firstName: 'Dana',
  lastName: 'Lee',
  headline: 'Agentforce architect',
  countryCode: 'AU',
  avatarUrl: 'https://cdn.example.com/dana.png',
};

describe('displayName', () => {
  it('joins first and last name', () => {
    expect(displayName('Dana', 'Lee', 'dana-lee')).toBe('Dana Lee');
  });

  it('uses whichever part exists', () => {
    expect(displayName('Sam', null, 'sam-ng')).toBe('Sam');
    expect(displayName('', 'Ng', 'sam-ng')).toBe('Ng');
  });

  it('falls back to the username with no name on file', () => {
    expect(displayName(null, null, 'dana-lee')).toBe('dana-lee');
    expect(displayName('', '', 'dana-lee')).toBe('dana-lee');
  });
});

describe('toSearchResultDto', () => {
  it('maps a row, passing an http avatar through and carrying no isPublic', () => {
    const dto = toSearchResultDto(ROW);

    expect(dto).toEqual({
      expertProfileId: 'p-1',
      username: 'dana-lee',
      name: 'Dana Lee',
      headline: 'Agentforce architect',
      countryCode: 'AU',
      avatarUrl: 'https://cdn.example.com/dana.png',
    });
    expect('isPublic' in dto).toBe(false);
  });

  it('gives a null avatar when the expert has none', () => {
    expect(toSearchResultDto({ ...ROW, avatarUrl: null }).avatarUrl).toBeNull();
  });

  it('gives a null avatar for a storage key when no CDN is configured', () => {
    expect(toSearchResultDto({ ...ROW, avatarUrl: 'avatars/dana.png' }).avatarUrl).toBeNull();
  });
});

describe('toFeaturedExpertDto', () => {
  it.each([true, false])('carries isPublic=%s through', (isPublic) => {
    expect(toFeaturedExpertDto({ ...ROW, isPublic }).isPublic).toBe(isPublic);
  });

  it('falls back to the username for an expert with no name', () => {
    expect(
      toFeaturedExpertDto({ ...ROW, firstName: null, lastName: null, isPublic: true }).name
    ).toBe('dana-lee');
  });
});
