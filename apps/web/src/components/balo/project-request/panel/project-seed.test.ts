import { describe, it, expect } from 'vitest';
import { validateDescription } from '@/components/balo/rich-text/plain-text';
import {
  descriptionTextToHtml,
  entryStepFor,
  freshDraftFields,
  hasOwnContent,
  initialStepFor,
  isNewSearch,
  isSeedEmpty,
  mergeSeedProductIds,
  panelModeFor,
  seedProductsChanged,
  seedSearchText,
  seedTextPatch,
  type PanelMode,
  type ProjectRequestSeed,
} from './project-seed';
import type { ProjectDraft } from './use-project-draft';

describe('descriptionTextToHtml', () => {
  it('escapes &, < and > and wraps a single <p>', () => {
    expect(descriptionTextToHtml('<b>&"x')).toBe('<p>&lt;b&gt;&amp;"x</p>');
  });

  it('splits on blank lines into paragraphs and keeps single newlines as breaks', () => {
    expect(descriptionTextToHtml('One\r\nTwo\n \n\n<Three>\n')).toBe(
      '<p>One<br>Two</p><p>&lt;Three&gt;</p>'
    );
  });

  it('passes validateDescription once the plain text is long enough', () => {
    const text = 'a'.repeat(121);
    expect(validateDescription(descriptionTextToHtml(text))).toBeNull();
  });

  it('does NOT pass validateDescription for a too-short text', () => {
    expect(validateDescription(descriptionTextToHtml('short'))).not.toBeNull();
  });
});

describe('seedTextPatch (a seed that CONTINUES the draft — fills blanks only)', () => {
  it.each(['', '   '])('fills a blank text box (%j)', (describeText) => {
    expect(seedTextPatch({ describeText }, { describeText: 'Migrate us' })).toEqual({
      describeText: 'Migrate us',
    });
  });

  it('keeps existing text (an edit made in the panel)', () => {
    const patch = seedTextPatch(
      { describeText: 'Edited in the panel' },
      { describeText: 'Seeded' }
    );
    expect(patch).toEqual({});
  });

  it('returns an empty patch for a seed with no text', () => {
    expect(seedTextPatch({ describeText: '' }, { productIds: ['p1'] })).toEqual({});
  });
});

const EMPTY_DRAFT: ProjectDraft = {
  routing: 'match',
  describeText: '',
  title: '',
  descriptionHtml: '',
  tagIds: [],
  productIds: [],
  documents: [],
  sharedDocumentKeys: [],
  manualDocumentKeys: [],
  budgetMinCents: null,
  budgetMaxCents: null,
  timeline: null,
  caseFileSelections: {},
  caseBriefSnapshot: null,
  source: 'manual',
  seededFrom: null,
  briefRefine: null,
};

describe('seedSearchText', () => {
  it.each<[ProjectRequestSeed, string | null]>([
    [{ describeText: 'Migrate' }, 'Migrate'],
    [{ productIds: ['p1'] }, null],
    [{}, null],
  ])('%j -> %j', (seed, expected) => {
    expect(seedSearchText(seed)).toBe(expected);
  });
});

describe('isNewSearch', () => {
  const typed = { ...EMPTY_DRAFT, describeText: 'Old project' };

  it('a search that differs from text saved on an earlier visit is NEW', () => {
    expect(isNewSearch(typed, { describeText: 'Migrate from Tableau' })).toBe(true);
  });

  it('the search that STARTED the draft continues it — even after its text was edited', () => {
    const edited = {
      ...EMPTY_DRAFT,
      describeText: 'Edited in the panel',
      seededFrom: { text: 'Migrate CPQ', productIds: [] },
    };
    expect(isNewSearch(edited, { describeText: 'Migrate CPQ' })).toBe(false);
  });

  it('a different search is new even though a search started the draft', () => {
    const seeded = {
      ...EMPTY_DRAFT,
      describeText: 'First search',
      seededFrom: { text: 'First search', productIds: [] },
    };
    expect(isNewSearch(seeded, { describeText: 'Another search' })).toBe(true);
  });

  it('a draft no search started, already holding this text (trimmed), continues', () => {
    expect(
      isNewSearch({ ...EMPTY_DRAFT, describeText: '  Same  ' }, { describeText: 'Same' })
    ).toBe(false);
  });

  it('a seed with no text (products from chips alone) is never new', () => {
    expect(isNewSearch(typed, { productIds: ['p1'] })).toBe(false);
  });
});

describe('freshDraftFields', () => {
  it('seeds the text box and records its search + chips', () => {
    expect(freshDraftFields({ describeText: 'Migrate', productIds: ['p1'] })).toEqual({
      describeText: 'Migrate',
      seededFrom: { text: 'Migrate', productIds: ['p1'] },
    });
  });

  it('a chips-only seed starts with an empty box', () => {
    expect(freshDraftFields({ productIds: ['p1'] })).toEqual({
      describeText: '',
      seededFrom: { text: null, productIds: ['p1'] },
    });
  });
});

describe('seedProductsChanged', () => {
  const seeded = { seededFrom: { text: 'x', productIds: ['a', 'b'] } };

  it('the same chips, in any order, are unchanged', () => {
    expect(seedProductsChanged(seeded, { productIds: ['b', 'a'] })).toBe(false);
  });

  it('an added or removed chip is a change', () => {
    expect(seedProductsChanged(seeded, { productIds: ['a', 'b', 'c'] })).toBe(true);
    expect(seedProductsChanged(seeded, { productIds: ['a'] })).toBe(true);
  });

  it('no chips against a draft no search seeded is unchanged; any chip is a change', () => {
    expect(seedProductsChanged({ seededFrom: null }, {})).toBe(false);
    expect(seedProductsChanged({ seededFrom: null }, { productIds: ['a'] })).toBe(true);
  });
});

describe('hasOwnContent', () => {
  it('an empty draft has none — routing, source and a cleared editor do not count', () => {
    expect(hasOwnContent(EMPTY_DRAFT)).toBe(false);
    expect(
      hasOwnContent({
        ...EMPTY_DRAFT,
        routing: 'direct',
        source: 'ai',
        descriptionHtml: '<p></p>',
        title: '  ',
      })
    ).toBe(false);
  });

  it('what the search seeded is not the visitor’s own: its text and chip products', () => {
    expect(
      hasOwnContent({
        ...EMPTY_DRAFT,
        describeText: 'Migrate CPQ',
        productIds: ['p1'],
        seededFrom: { text: 'Migrate CPQ', productIds: ['p1'] },
      })
    ).toBe(false);
  });

  it.each<[string, Partial<ProjectDraft>]>([
    ['edited search text', { describeText: 'Migrate CPQ and billing' }],
    ['a title', { title: 'Edited' }],
    ['a written brief', { descriptionHtml: '<p>My own brief</p>' }],
    ['a product beyond the chips', { productIds: ['p1', 'p2'] }],
    ['tags', { tagIds: ['t1'] }],
    [
      'documents',
      {
        documents: [
          { r2Key: 'k', fileName: 'a.pdf', contentType: 'application/pdf', sizeBytes: 1 },
        ],
      },
    ],
    ['a budget minimum (even 0)', { budgetMinCents: 0 }],
    ['a budget maximum', { budgetMaxCents: 100 }],
    ['a timeline', { timeline: '6 weeks' }],
  ])('counts %s', (_label, patch) => {
    const seeded = {
      ...EMPTY_DRAFT,
      describeText: 'Migrate CPQ',
      productIds: ['p1'],
      seededFrom: { text: 'Migrate CPQ', productIds: ['p1'] },
    };
    expect(hasOwnContent({ ...seeded, ...patch })).toBe(true);
  });
});

describe('mergeSeedProductIds', () => {
  const liveIds = new Set(['p1', 'p2', 'p3']);

  it('unions new, live seeded ids onto the draft ids', () => {
    expect(mergeSeedProductIds(['p1'], ['p2'], liveIds)).toEqual(['p1', 'p2']);
  });

  it('keeps the draft ids untouched and in order', () => {
    expect(mergeSeedProductIds(['p3', 'p1'], ['p2'], liveIds)).toEqual(['p3', 'p1', 'p2']);
  });

  it('drops a stale seeded id not present in the live taxonomy', () => {
    expect(mergeSeedProductIds(['p1'], ['stale-id'], liveIds)).toBeNull();
  });

  it('returns null when every seeded id is already in the draft', () => {
    expect(mergeSeedProductIds(['p1', 'p2'], ['p1'], liveIds)).toBeNull();
  });

  it('returns null for an empty seed list', () => {
    expect(mergeSeedProductIds(['p1'], [], liveIds)).toBeNull();
  });

  it('de-duplicates repeated seeded ids', () => {
    expect(mergeSeedProductIds([], ['p1', 'p1'], liveIds)).toEqual(['p1']);
  });
});

describe('isSeedEmpty', () => {
  it('is true for undefined', () => {
    expect(isSeedEmpty(undefined)).toBe(true);
  });

  it('is true for an all-empty seed', () => {
    expect(isSeedEmpty({})).toBe(true);
  });

  it('is false when text is present', () => {
    expect(isSeedEmpty({ describeText: 'x' })).toBe(false);
  });

  it('is false when product ids are present', () => {
    expect(isSeedEmpty({ productIds: ['p1'] })).toBe(false);
  });

  it('is true for an empty productIds array', () => {
    expect(isSeedEmpty({ productIds: [] })).toBe(true);
  });
});

describe('panelModeFor / entryStepFor', () => {
  it.each<[boolean, boolean, PanelMode, string]>([
    [false, false, 'client', 'describe'],
    [false, true, 'raise', 'start'],
    [true, false, 'case', 'manual'],
    [true, true, 'case', 'manual'],
  ])('case=%s raise=%s -> %s, opening at %s', (isCase, isRaise, mode, step) => {
    expect(panelModeFor(isCase, isRaise)).toBe(mode);
    expect(entryStepFor(mode)).toBe(step);
  });
});

describe('initialStepFor', () => {
  const manualDraft = {
    source: 'manual',
    title: '',
    descriptionHtml: '',
    briefRefine: null,
  } as const;
  const titled = { ...manualDraft, title: 'Typed by hand' };
  const described = { ...manualDraft, descriptionHtml: '<p>Typed by hand</p>' };
  const aiDraft = { ...titled, source: 'ai' } as const;
  const refineState = {
    facts: {},
    deadline: null,
    questions: [],
    skipped: [],
    staleStated: [],
    questionsShown: 0,
  };
  const checkedDraft = { ...aiDraft, briefRefine: refineState };
  const seed: ProjectRequestSeed = { describeText: 'Migrate us' };

  it.each<
    [
      string,
      PanelMode,
      ProjectRequestSeed | undefined,
      boolean,
      Pick<ProjectDraft, 'source' | 'title' | 'descriptionHtml' | 'briefRefine'>,
      string,
    ]
  >([
    ['a fresh client mount', 'client', undefined, false, manualDraft, 'describe'],
    ['a seeded client mount', 'client', seed, false, manualDraft, 'describe'],
    ['a chips-only seed', 'client', { productIds: ['p1'] }, false, manualDraft, 'describe'],
    ['a resume with a title', 'client', undefined, true, titled, 'manual'],
    ['a resume with a description', 'client', undefined, true, described, 'manual'],
    ['a resume with no form content', 'client', undefined, true, manualDraft, 'describe'],
    [
      'a resume with only a cleared editor',
      'client',
      undefined,
      true,
      { ...manualDraft, descriptionHtml: '<p></p>' },
      'describe',
    ],
    ['a resumed AI draft', 'client', undefined, true, aiDraft, 'describe'],
    ['an AI draft with facts to check', 'client', undefined, false, checkedDraft, 'refine'],
    ['an AI draft with facts and a hero seed', 'client', seed, false, checkedDraft, 'describe'],
    [
      'an AI draft with facts, empty of form text',
      'client',
      undefined,
      false,
      { ...checkedDraft, title: '' },
      'describe',
    ],
    ['a staff raise over an AI draft with facts', 'raise', undefined, true, checkedDraft, 'upload'],
    ['form content without a resume', 'client', undefined, false, titled, 'describe'],
    ['a fresh raise mount', 'raise', undefined, false, manualDraft, 'start'],
    ['a seeded raise mount', 'raise', seed, false, manualDraft, 'manual'],
    ['a resumed raise mount', 'raise', undefined, true, manualDraft, 'manual'],
    ['a resumed AI raise draft', 'raise', undefined, true, aiDraft, 'upload'],
    ['a case mount over an AI resume', 'case', undefined, true, aiDraft, 'manual'],
    ['a case mount with a seed', 'case', seed, false, manualDraft, 'manual'],
  ])('%s (%s) opens at the right step', (_label, mode, stepSeed, resumeDraft, draft, step) => {
    expect(initialStepFor({ seed: stepSeed, resumeDraft, draft, mode })).toBe(step);
  });
});
