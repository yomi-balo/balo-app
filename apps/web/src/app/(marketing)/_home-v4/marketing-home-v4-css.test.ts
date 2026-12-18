import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { resolveRouteDir, stripBlockComments } from '@/invariants/_source-scan';

/**
 * BAL-715 / BAL-716 — the source-scan guard over every marketing v4 stylesheet: the home's two
 * sheets (`_home-v4/`), the shared design system (`_shared/`) and the three content pages' own
 * sheets. It reads the CSS as text and asserts the design rules mechanically; no regex (S5852),
 * only `indexOf`/`includes` walks and a brace parser.
 *
 * ⚠ The three page sheets do not exist until their packages land, so the directory-listing test
 * (and the pricing check) fail loudly rather than pass vacuously over an empty list.
 */
const SHEET_DIRS = [
  {
    dir: '_home-v4',
    files: ['marketing-home-v4.css', 'proof.css'],
    accent: ['.mk4-step-num', '.mk4-start-chip', '.mk4-quote-mark'],
  },
  { dir: '_shared', files: ['marketing-v4.css'], accent: [] },
  {
    dir: 'how-it-works/_components',
    files: ['how-it-works.css'],
    accent: ['.mk4-hiw-step-num', '.mk4-hiw-quote-mark'],
  },
  { dir: 'for-experts/_components', files: ['for-experts.css'], accent: [] },
  { dir: 'pricing/_components', files: ['pricing.css'], accent: [] },
] as const;

const SHARED_FILE = 'marketing-v4.css';

/**
 * The one `--mk4-` custom property a non-shared sheet may declare: `proof.css`'s unitless
 * testimonial-cards-per-view count. It is layout, not a colour token, and predates BAL-716.
 */
const NON_TOKEN_CUSTOM_PROPERTIES = new Set(['--mk4-t-per']);

function routeDir(dir: string): string {
  return resolveRouteDir([`src/app/(marketing)/${dir}`, `apps/web/src/app/(marketing)/${dir}`]);
}

const dirs = SHEET_DIRS.map((entry) => {
  const abs = routeDir(entry.dir);
  const listed = abs === '' ? [] : readdirSync(abs).filter((f) => f.endsWith('.css'));
  return { ...entry, abs, listed };
});
const sheets = dirs.flatMap(({ dir, abs, listed, accent }) =>
  listed.map((file) => ({
    dir,
    file,
    accent: new Set<string>(accent),
    shared: file === SHARED_FILE,
    css: stripBlockComments(readFileSync(`${abs}/${file}`, 'utf8')),
  }))
);
const sheetCss = (dir: string, file: string): string =>
  sheets.find((s) => s.dir === dir && s.file === file)?.css ?? '';
const MAIN_CSS = sheetCss('_home-v4', 'marketing-home-v4.css');
const SHARED_CSS = sheetCss('_shared', SHARED_FILE);
const PRICING_CSS = sheetCss('pricing/_components', 'pricing.css');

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

describe('marketing v4 stylesheets — found', () => {
  it.each(dirs)('$dir holds exactly its expected sheets', ({ listed, files }) => {
    expect([...listed].sort()).toEqual([...files].sort());
  });

  it('reads every sheet with non-trivial content', () => {
    expect(sheets).toHaveLength(dirs.reduce((n, d) => n + d.files.length, 0));
    for (const sheet of sheets) expect(sheet.css.length).toBeGreaterThan(300);
  });
});

describe.each(sheets)('$dir/$file — design rules', ({ css, accent, shared }) => {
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

  it('holds hex colours only in the two token blocks of the shared sheet', () => {
    for (const { selector, body } of styleRules(css)) {
      if (shared && TOKEN_SELECTORS.has(selector)) continue;
      expect(hasHexColour(body), `hex colour in "${selector}"`).toBe(false);
    }
  });

  it('uses the orange accent tokens only on the sanctioned selectors of this sheet', () => {
    for (const { selector, body } of styleRules(css)) {
      if (!body.includes('var(--mk4-accent')) continue;
      expect(accent.has(selector), `accent used on "${selector}"`).toBe(true);
    }
  });

  it('declares a --mk4- custom property only in the shared sheet (bar the carousel count)', () => {
    if (shared) return;
    for (const { body } of styleRules(css)) {
      for (const declaration of body.split(';').map((d) => d.trim())) {
        if (!declaration.startsWith('--mk4-')) continue;
        const name = declaration.split(':')[0] ?? '';
        expect(NON_TOKEN_CUSTOM_PROPERTIES.has(name), `custom property "${declaration}"`).toBe(
          true
        );
      }
    }
  });
});

describe.each(sheets)('$dir/$file — expert card isolation', ({ css }) => {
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

describe('_shared/marketing-v4.css — tokens and shared primitives', () => {
  const rules = styleRules(SHARED_CSS);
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
      '--mk4-navy-line',
      '--mk4-surface-alt',
      '--mk4-accent',
      '--mk4-accent-tint',
      '--mk4-accent-ink',
      '--mk4-tint-line',
      '--mk4-tint-line-strong',
      '--mk4-navy-card',
      '--mk4-navy-card-line',
      '--mk4-navy-accent',
    ]) {
      expect(light.includes(`${token}:`), `${token} missing from .mk4-page`).toBe(true);
      expect(dark.includes(`${token}:`), `${token} missing from .dark .mk4-page`).toBe(true);
    }
  });

  it('declares the orange accent as the reference orange', () => {
    expect(bodyOf('.mk4-page').toLowerCase()).toContain('--mk4-accent: #ff7a1a');
  });

  it('keeps every button at least 44px tall', () => {
    const body = bodyOf('.mk4-btn');
    const start = body.indexOf('min-height:') + 'min-height:'.length;
    const px = Number.parseInt(body.slice(start, body.indexOf('px', start)).trim(), 10);
    expect(px).toBeGreaterThanOrEqual(44);
  });

  it('keeps every text link at least 44px tall', () => {
    expect(bodyOf('.mk4-link')).toContain('min-height: 44px');
  });

  it('collapses to 20px padding, 44px h1 and 32px h2 at 720px and below', () => {
    const media = parseRules(SHARED_CSS).find((r) => r.selector === '@media (max-width: 720px)');
    expect(media).toBeDefined();
    const body = media?.body ?? '';
    expect(body).toContain('padding: 0 20px');
    expect(body).toContain('font-size: 44px');
    expect(body).toContain('font-size: 32px');
  });

  it('lays the feature tiles out as 4 columns, 2 at 980px and 1 at 720px', () => {
    expect(bodyOf('.mk4-tile-grid')).toContain('repeat(4, minmax(0, 1fr))');
    const at980 = parseRules(SHARED_CSS).find((r) => r.selector === '@media (max-width: 980px)');
    expect(at980?.body).toContain('.mk4-tile-grid');
    expect(at980?.body).toContain('repeat(2, minmax(0, 1fr))');
    const at720 = parseRules(SHARED_CSS).find((r) => r.selector === '@media (max-width: 720px)');
    expect(at720?.body).toContain('.mk4-tile-grid');
    expect(at720?.body).toContain('grid-template-columns: minmax(0, 1fr)');
  });

  it('hides a collapsed FAQ answer', () => {
    expect(bodyOf('.mk4-faq-a[hidden]')).toContain('display: none');
  });
});

describe('marketing-home-v4.css — ownership', () => {
  const rules = styleRules(MAIN_CSS);
  const bodyOf = (selector: string): string =>
    rules.find((r) => r.selector === selector)?.body ?? '';

  it('leaves the shared tokens and primitives to the shared sheet', () => {
    const selectors = rules.map((r) => r.selector);
    expect(selectors).not.toContain('.mk4-page');
    expect(selectors).not.toContain('.dark .mk4-page');
    expect(selectors).not.toContain('.mk4-btn');
    expect(selectors).not.toContain('.mk4-wrap');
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

    const narrow = parseRules(MAIN_CSS).find((r) => r.selector === '@media (max-width: 879.98px)');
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

  it('keeps the section variants at the small-screen section padding they always had', () => {
    const media = parseRules(MAIN_CSS).find((r) => r.selector === '@media (max-width: 720px)');
    const nested = parseRules(media?.body ?? '');
    const variants = nested.find((r) => r.selector.includes('.mk4-section--why'));
    expect(variants?.selector).toContain('.mk4-section--packages');
    expect(variants?.selector).toContain('.mk4-section--paths');
    expect(variants?.body).toContain('padding: 64px 0');
    // Compound selectors: specificity, not stylesheet load order, decides against `.mk4-section`.
    for (const variant of ['why', 'packages', 'paths']) {
      const compound = `.mk4-section.mk4-section--${variant}`;
      expect(variants?.selector).toContain(compound);
      expect(rules.map((r) => r.selector)).toContain(compound);
    }
  });

  it('never pulls the hero under the sticky header with a negative margin', () => {
    expect(bodyOf('.mk4-hero').includes('margin-top: -')).toBe(false);
  });
});

describe('pricing.css — the comparison table stacks on phones', () => {
  it('turns each row into a card with a data-label caption at 720px and below', () => {
    const media = parseRules(PRICING_CSS).find((r) => r.selector === '@media (max-width: 720px)');
    expect(media).toBeDefined();
    const body = media?.body ?? '';
    expect(body).toContain('attr(data-label)');
    const nested = parseRules(body);
    const row = nested.find((r) => r.selector.split(',').some((p) => p.trim().endsWith(' tr')));
    expect(row, 'a `tr` rule inside the 720px block').toBeDefined();
    expect(row?.body).toContain('display: block');
  });
});
