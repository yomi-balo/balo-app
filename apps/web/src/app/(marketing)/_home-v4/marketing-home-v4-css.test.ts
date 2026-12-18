import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { resolveRouteDir, stripBlockComments } from '@/invariants/_source-scan';

/**
 * BAL-715 — the source-scan guard over every stylesheet in `_home-v4/` (`marketing-home-v4.css`
 * plus the proof section's `proof.css`). It reads the CSS as text and asserts the design rules
 * mechanically; no regex (S5852), only `indexOf`/`includes` walks and a brace parser.
 */
const V4_DIR = resolveRouteDir([
  'src/app/(marketing)/_home-v4',
  'apps/web/src/app/(marketing)/_home-v4',
]);
const CSS_FILES = V4_DIR === '' ? [] : readdirSync(V4_DIR).filter((f) => f.endsWith('.css'));
const sheets = CSS_FILES.map((file) => ({
  file,
  css: stripBlockComments(readFileSync(`${V4_DIR}/${file}`, 'utf8')),
}));
const MAIN = sheets.find((s) => s.file === 'marketing-home-v4.css');

interface Rule {
  readonly selector: string;
  readonly body: string;
}

/** Every `{}` block at any depth, flattened: its prelude (selector or at-rule) and raw body. */
function parseRules(css: string): Rule[] {
  const rules: Rule[] = [];
  const stack: { prelude: string; start: number }[] = [];
  let preludeStart = 0;
  for (let i = 0; i < css.length; i += 1) {
    const ch = css[i];
    if (ch === '{') {
      stack.push({ prelude: css.slice(preludeStart, i).trim(), start: i + 1 });
      preludeStart = i + 1;
    } else if (ch === '}') {
      const top = stack.pop();
      if (top !== undefined) rules.push({ selector: top.prelude, body: css.slice(top.start, i) });
      preludeStart = i + 1;
    } else if (ch === ';' && stack.length === 0) {
      preludeStart = i + 1;
    }
  }
  return rules;
}

const styleRules = (css: string): Rule[] =>
  parseRules(css).filter((r) => !r.selector.startsWith('@'));
const TOKEN_SELECTORS = new Set(['.mk4-page', '.dark .mk4-page']);

function hasHexColour(body: string): boolean {
  let i = body.indexOf('#');
  while (i !== -1) {
    const next = body.charAt(i + 1);
    if (/[0-9a-f]/i.test(next)) return true;
    i = body.indexOf('#', i + 1);
  }
  return false;
}

describe('_home-v4 stylesheets — found', () => {
  it('reads both sheets with non-trivial content', () => {
    expect(CSS_FILES.sort()).toEqual(['marketing-home-v4.css', 'proof.css']);
    for (const sheet of sheets) expect(sheet.css.length).toBeGreaterThan(500);
  });
});

describe.each(sheets)('$file — design rules', ({ css }) => {
  it('has no gradient', () => {
    expect(css.includes('gradient(')).toBe(false);
  });

  it('has no box-shadow (cards are flat)', () => {
    expect(css.includes('box-shadow')).toBe(false);
  });

  it('has no @import', () => {
    expect(css.includes('@import')).toBe(false);
  });

  it('prefixes every selector with .mk4- or .dark .mk4-', () => {
    for (const { selector } of styleRules(css)) {
      for (const part of selector.split(',').map((p) => p.trim())) {
        expect(
          part.startsWith('.mk4-') || part.startsWith('.dark .mk4-'),
          `selector "${part}" is not .mk4- scoped`
        ).toBe(true);
      }
    }
  });

  it('holds hex colours only in the two token blocks', () => {
    for (const { selector, body } of styleRules(css)) {
      if (TOKEN_SELECTORS.has(selector)) continue;
      expect(hasHexColour(body), `hex colour in "${selector}"`).toBe(false);
    }
  });

  it('uses the orange accent tokens only on the three sanctioned selectors', () => {
    const allowed = new Set(['.mk4-step-num', '.mk4-start-chip', '.mk4-quote-mark']);
    for (const { selector, body } of styleRules(css)) {
      if (!body.includes('var(--mk4-accent')) continue;
      expect(allowed.has(selector), `accent used on "${selector}"`).toBe(true);
    }
  });
});

describe.each(sheets)('$file — expert card isolation', ({ css }) => {
  const parts = styleRules(css).flatMap(({ selector }) => selector.split(',').map((p) => p.trim()));

  it('never targets a bare `a` or `button` (an element colour rule would reach ExpertCard)', () => {
    for (const part of parts) {
      for (const token of part.split(' ').filter((t) => t !== '' && t !== '>')) {
        const base = token.split(':')[0] ?? '';
        expect(['a', 'button'].includes(base), `"${token}" in "${part}"`).toBe(false);
      }
    }
  });

  it('never styles inside the expert frame, so the card keeps its own white primary-button label', () => {
    for (const part of parts) {
      expect(part.includes('.mk4-expert-frame '), `descendant rule "${part}"`).toBe(false);
    }
    const frame = styleRules(css).find((r) => r.selector === '.mk4-expert-frame');
    if (frame !== undefined) expect(frame.body.includes('color')).toBe(false);
  });
});

describe('marketing-home-v4.css — tokens and ownership', () => {
  const rules = styleRules(MAIN?.css ?? '');
  const bodyOf = (selector: string): string =>
    rules.find((r) => r.selector === selector)?.body ?? '';

  it('declares the shared tokens once on .mk4-page and overrides them in .dark .mk4-page', () => {
    const light = bodyOf('.mk4-page');
    const dark = bodyOf('.dark .mk4-page');
    for (const token of [
      '--mk4-tint',
      '--mk4-tint-ink',
      '--mk4-hero-bg',
      '--mk4-navy',
      '--mk4-navy-text',
      '--mk4-surface-alt',
      '--mk4-accent',
      '--mk4-accent-tint',
      '--mk4-accent-ink',
    ]) {
      expect(light.includes(`${token}:`), `${token} missing from .mk4-page`).toBe(true);
      expect(dark.includes(`${token}:`), `${token} missing from .dark .mk4-page`).toBe(true);
    }
  });

  it('declares the orange accent as the reference orange', () => {
    expect(bodyOf('.mk4-page').toLowerCase()).toContain('--mk4-accent: #ff7a1a');
  });

  it('leaves the proof section rules to proof.css', () => {
    const selectors = rules.map((r) => r.selector).join('\n');
    expect(selectors.includes('.mk4-t-')).toBe(false);
    expect(selectors.includes('.mk4-logo')).toBe(false);
    expect(selectors.includes('.mk4-quote-mark')).toBe(false);
  });

  it('lays the experts out as three full-width columns, one capped column below 880px', () => {
    expect(bodyOf('.mk4-expert-grid')).toContain(
      'grid-template-columns: repeat(3, minmax(0, 1fr))'
    );
    // Nothing may narrow or re-centre the track list (the old `auto-fit` + `justify-content`).
    expect(bodyOf('.mk4-expert-grid')).not.toContain('auto-fit');
    expect(bodyOf('.mk4-expert-grid')).not.toContain('justify-content');
    expect(bodyOf('.mk4-expert-grid')).not.toContain('max-width');

    const narrow = parseRules(MAIN?.css ?? '').find(
      (r) => r.selector === '@media (max-width: 879.98px)'
    );
    expect(narrow).toBeDefined();
    expect(narrow?.body).toContain('.mk4-expert-grid');
    expect(narrow?.body).toContain('grid-template-columns: minmax(0, 1fr)');
    expect(narrow?.body).toContain('.mk4-expert-frame');
    expect(narrow?.body).toContain('max-width: 440px');
    expect(narrow?.body).toContain('margin-inline: auto');
  });

  it('reserves height for the expert skeleton cards, flat and token-coloured', () => {
    const body = bodyOf('.mk4-expert-skel');
    expect(body).toContain('min-height:');
    expect(body).toContain('border: 1px solid var(--border)');
    expect(body).toContain('var(--mk4-surface-alt)');
  });

  it('keeps every button at least 44px tall', () => {
    const body = bodyOf('.mk4-btn');
    const start = body.indexOf('min-height:') + 'min-height:'.length;
    const px = Number.parseInt(body.slice(start, body.indexOf('px', start)).trim(), 10);
    expect(px).toBeGreaterThanOrEqual(44);
  });

  it('collapses to 20px padding, 44px h1 and 32px h2 at 720px and below', () => {
    const css = MAIN?.css ?? '';
    const media = parseRules(css).find((r) => r.selector === '@media (max-width: 720px)');
    expect(media).toBeDefined();
    const body = media?.body ?? '';
    expect(body).toContain('padding: 0 20px');
    expect(body).toContain('font-size: 44px');
    expect(body).toContain('font-size: 32px');
  });

  it('never pulls the hero under the sticky header with a negative margin', () => {
    expect(bodyOf('.mk4-hero').includes('margin-top: -')).toBe(false);
  });
});
