import { describe, it, expect } from 'vitest';
import type { ProductsByCategory, ProjectTagsByGroup } from '@balo/db';
import {
  buildProductNameMap,
  flattenTaxonomyOptions,
  mapProductsByCategoryToTaxonomy,
  mapProjectTagsByGroupToTaxonomy,
  EMPTY_TAXONOMY,
  type ProductTaxonomy,
} from './taxonomy';

function category(
  id: string,
  name: string,
  products: Array<{ id: string; name: string }>
): ProductsByCategory {
  return {
    category: { id, name, slug: name.toLowerCase().replace(/\s+/g, '-'), sortOrder: 0 },
    products: products.map((p, i) => ({ id: p.id, name: p.name, slug: p.name, sortOrder: i })),
  };
}

const taxonomy: ProductTaxonomy = {
  groups: [
    { id: 'g1', name: 'AI', items: [{ id: 'a1', name: 'Agentforce' }] },
    {
      id: 'g2',
      name: 'Industry Clouds',
      items: [
        { id: 'i1', name: 'Health Cloud' },
        { id: 'i2', name: 'Financial Services Cloud' },
      ],
    },
  ],
};

describe('mapProductsByCategoryToTaxonomy', () => {
  it('maps categories to groups and products to items keyed by UUID', () => {
    const result = mapProductsByCategoryToTaxonomy([
      category('cat-ai', 'AI', [{ id: 'sk-agent', name: 'Agentforce' }]),
      category('cat-ind', 'Industry Clouds', [{ id: 'sk-health', name: 'Health Cloud' }]),
    ]);
    expect(result).toEqual({
      groups: [
        { id: 'cat-ai', name: 'AI', items: [{ id: 'sk-agent', name: 'Agentforce' }] },
        {
          id: 'cat-ind',
          name: 'Industry Clouds',
          items: [{ id: 'sk-health', name: 'Health Cloud' }],
        },
      ],
    });
  });

  it('returns an empty groups list for no categories', () => {
    expect(mapProductsByCategoryToTaxonomy([])).toEqual(EMPTY_TAXONOMY);
  });
});

describe('mapProjectTagsByGroupToTaxonomy', () => {
  function group(
    id: string,
    name: string,
    tags: Array<{ id: string; name: string }>
  ): ProjectTagsByGroup {
    return {
      group: { id, name, slug: name.toLowerCase().replace(/\s+/g, '-'), sortOrder: 0 },
      tags: tags.map((t, i) => ({ id: t.id, name: t.name, slug: t.name, sortOrder: i })),
    };
  }

  it('maps tag groups to groups and tags to items keyed by UUID', () => {
    const result = mapProjectTagsByGroupToTaxonomy([
      group('grp-found', 'Foundational', [
        { id: 'tag-impl', name: 'New Salesforce Implementation' },
      ]),
      group('grp-opt', 'Optimization', [{ id: 'tag-auto', name: 'Automation Setup' }]),
    ]);
    expect(result).toEqual({
      groups: [
        {
          id: 'grp-found',
          name: 'Foundational',
          items: [
            {
              id: 'tag-impl',
              name: 'New Salesforce Implementation',
              slug: 'New Salesforce Implementation',
            },
          ],
        },
        {
          id: 'grp-opt',
          name: 'Optimization',
          items: [{ id: 'tag-auto', name: 'Automation Setup', slug: 'Automation Setup' }],
        },
      ],
    });
  });

  it('returns an empty groups list for no tag groups', () => {
    expect(mapProjectTagsByGroupToTaxonomy([])).toEqual(EMPTY_TAXONOMY);
  });

  it('produces a taxonomy compatible with buildProductNameMap', () => {
    const taxonomy = mapProjectTagsByGroupToTaxonomy([
      group('g', 'G', [
        { id: 't1', name: 'Tag One' },
        { id: 't2', name: 'Tag Two' },
      ]),
    ]);
    expect(buildProductNameMap(taxonomy)).toEqual({ t1: 'Tag One', t2: 'Tag Two' });
  });

  it('carries each project tag slug so a caller can recognise it', () => {
    const result = mapProjectTagsByGroupToTaxonomy([
      group('g', 'G', [{ id: 't1', name: 'Tag One' }]),
    ]);
    expect(result.groups[0]?.items[0]?.slug).toBe('Tag One');
  });
});

describe('buildProductNameMap', () => {
  it('maps every product id to its name across all groups (including Industry Clouds)', () => {
    expect(buildProductNameMap(taxonomy)).toEqual({
      a1: 'Agentforce',
      i1: 'Health Cloud',
      i2: 'Financial Services Cloud',
    });
  });

  it('returns an empty map for an empty taxonomy', () => {
    expect(buildProductNameMap(EMPTY_TAXONOMY)).toEqual({});
  });

  it('does not contain ids that are not in the taxonomy (caller must fall back)', () => {
    const map = buildProductNameMap(taxonomy);
    expect(map['unknown-id']).toBeUndefined();
  });
});

describe('flattenTaxonomyOptions', () => {
  it('flattens all items across groups in order', () => {
    expect(flattenTaxonomyOptions(taxonomy)).toEqual([
      { id: 'a1', name: 'Agentforce' },
      { id: 'i1', name: 'Health Cloud' },
      { id: 'i2', name: 'Financial Services Cloud' },
    ]);
  });

  it('returns an empty list for an empty taxonomy', () => {
    expect(flattenTaxonomyOptions(EMPTY_TAXONOMY)).toEqual([]);
  });
});
