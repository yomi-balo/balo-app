import { describe, expect, it } from 'vitest';
import { MAX_PROJECT_DESCRIPTION_TEXT_LENGTH } from '@balo/shared/project-requests';
import { DESCRIPTION_MIN_TEXT, MESSAGE_MAX_TEXT } from '@balo/shared/rich-text';
import { ExtractError } from './contract';
import { readSnapshot, type BubbleMeta } from './meta';
import { BUBBLE_DEFAULT_TERMS, resolveTextFields, TEXT_FIELDS } from './text-fields';

describe('resolveTextFields', () => {
  it('resolves every mapped caption against the real snapshot', async () => {
    const snapshot = await readSnapshot();
    expect(() => resolveTextFields(snapshot)).not.toThrow();
  });

  it('names a per-term type that lacks Locked', async () => {
    const snapshot = await readSnapshot();
    const type = snapshot.types['📄project:terms'];
    if (type === undefined) throw new Error('fixture type missing');
    const broken: BubbleMeta = {
      ...snapshot,
      types: {
        ...snapshot.types,
        '📄project:terms': { ...type, fields: type.fields.filter((f) => f.display !== 'Locked') },
      },
    };
    expect(() => resolveTextFields(broken)).toThrow(ExtractError);
    expect(() => resolveTextFields(broken)).toThrow('📄project:terms · Locked');
  });

  it('names a type that is not extracted', async () => {
    const [first] = TEXT_FIELDS;
    if (first === undefined) throw new Error('empty field map');
    const snapshot = await readSnapshot();
    expect(() => resolveTextFields(snapshot, [{ ...first, typeKey: '⚙️system' }])).toThrow(
      'not extracted'
    );
  });
});

describe('TEXT_FIELDS limits', () => {
  it('gives the EoI pitch the description minimum as well as its maximum', () => {
    const entry = TEXT_FIELDS.find((e) => e.typeKey === '📄project:eoi');
    expect(entry?.output).toEqual({
      kind: 'html',
      profile: 'project',
      limits: {
        minTextLength: DESCRIPTION_MIN_TEXT,
        maxTextLength: MAX_PROJECT_DESCRIPTION_TEXT_LENGTH,
      },
    });
  });

  it('caps the message field at the shared message limit', () => {
    const entry = TEXT_FIELDS.find((e) => e.typeKey === '💬message');
    expect(entry?.output).toEqual({
      kind: 'html',
      profile: 'message',
      limits: { maxTextLength: MESSAGE_MAX_TEXT },
    });
  });
});

describe('BUBBLE_DEFAULT_TERMS', () => {
  it('holds the fixed fee and time and materials wordings', () => {
    expect(BUBBLE_DEFAULT_TERMS).toHaveLength(2);
    expect(BUBBLE_DEFAULT_TERMS[0]).toContain('fixed fee contract');
    expect(BUBBLE_DEFAULT_TERMS[1]).toContain('time & materials contract');
  });
});
