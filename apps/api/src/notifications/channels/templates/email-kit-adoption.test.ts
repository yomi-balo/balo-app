import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const TEMPLATES_DIR = dirname(fileURLToPath(import.meta.url));

const KIT_MODULE = 'email-kit.tsx';

const VALUE_IMPORT = /^import\s(?!type\b)[^;]*?from '\.\/([\w-]+)\.js'/gm;

const FRAME_ELEMENT = /<(Html|Head|Body|Container|Heading)[\s>]/;

const EMAIL_COMPONENT_EXPORT = /export function \w+Email\b/;

const ANTI_VACUITY_FILES = [
  'project-status-email.tsx',
  'notice-shell.tsx',
  'case-billing-emails.tsx',
  'party-domain-join.tsx',
  'calendar-reconnect-required.tsx',
  'credit-topup-completed.tsx',
  'meeting-absence-emails.tsx',
  'meeting-calendar-invite.tsx',
  'change-order-emails.tsx',
  'engagement-review-decision-emails.tsx',
  'index.ts',
  'shared.tsx',
  'review-email-shared.tsx',
  'welcome.tsx',
  'meeting-guest-emails.tsx',
  'in-app-templates.ts',
];

const MIN_SCAN_SET_SIZE = 85;

const ARROW_BEFORE_DELIMITER = /→\s*['"`<]/;

const PILL_IDENTIFIER = /\w*[pP]ill(Style|Label|Tone|Base)\b/;

const SHELL_BASE_URL_NOT_ORIGIN = /\bbaseUrl=(?!\{(?:props\.)?baseUrl\})/;

const REGISTRY_MODULE = 'index.ts';

const REGISTRY_BASE_URL_NOT_ORIGIN = /\bbaseUrl\b(?!:\s*BASE_URL\s*[,}])/;

const FORBIDDEN_PATTERNS: readonly { readonly name: string; readonly pattern: RegExp }[] = [
  { name: 'linear-gradient', pattern: /linear-gradient/ },
  {
    name: 'legacy component or pill prop',
    pattern:
      /\b(StatusPill|LogoRow|Callout|SmallHero|SupportFooter|MeetingWhenBlock|statusPillBase|pillLabel|pillStyle|pillTone)\b/,
  },
  {
    name: 'retired review or hero style',
    pattern: /\b(reviewColors|reviewStyles|heroHeadingBase|smallHero|heroBase)\b/,
  },
  { name: 'pill style/label identifier', pattern: PILL_IDENTIFIER },
  { name: 'non-origin URL passed to the shell', pattern: SHELL_BASE_URL_NOT_ORIGIN },
  { name: 'web font stack', pattern: /DM Sans|fonts\.googleapis/ },
  { name: 'shared.* access', pattern: /(?<![/\w-])shared\./ },
  { name: 'colors.* access', pattern: /(?<![/\w-])colors\./ },
  {
    name: 'EmailShell imported from ./shared.js',
    pattern: /import\s(?!type\b)[^;]*\bEmailShell\b[^;]*from '\.\/shared\.js'/,
  },
  { name: 'arrow glyph ending a label', pattern: ARROW_BEFORE_DELIMITER },
];

const PICTOGRAPHIC = /\p{Extended_Pictographic}/u;

/**
 * Exact string literals that may carry an emoji: celebratory heading copy and email subject
 * lines, which are live copy and not CTA labels. Any other pictographic character in a kit
 * consumer's code fails, whatever shape the label takes (ternary, template literal, wrapper).
 */
const EMOJI_ALLOWLIST: readonly {
  readonly file: string;
  readonly literal: string;
  readonly reason: string;
}[] = [
  {
    file: 'change-order-emails.tsx',
    literal: 'Your change was approved 🎉',
    reason: 'celebratory notice heading copy',
  },
  {
    file: 'engagement-review-decision-emails.tsx',
    literal: 'Your project was accepted 🎉',
    reason: 'celebratory notice heading copy',
  },
  {
    file: 'engagement-review-decision-emails.tsx',
    literal: 'Project complete 🎉',
    reason: 'celebratory notice heading copy',
  },
  {
    file: 'index.ts',
    literal: ' is complete 🎉',
    reason: 'project-complete email subject line',
  },
  {
    file: 'index.ts',
    literal: '(projectTitle)} 🎉',
    reason: 'project-accepted email subject line',
  },
  {
    file: 'rerouted-notice.ts',
    literal: 'Project accepted 🎉',
    reason: 'celebratory title copy for the agency-voiced accepted notice',
  },
  {
    file: 'rerouted-notice.ts',
    literal: '${t} 🎉',
    reason: 'project-accepted email subject line, agency voice',
  },
  {
    file: 'rerouted-notice.ts',
    literal: 'Project complete 🎉',
    reason: 'celebratory title copy for the agency-voiced auto-accepted notice',
  },
  {
    file: 'rerouted-notice.ts',
    literal: ' is complete 🎉',
    reason: 'project-complete email subject line, agency voice',
  },
  {
    file: 'promo-redeemed.tsx',
    literal: 'all set 🎉',
    reason: 'celebratory title copy',
  },
];

/** Modules whose pictographic characters are not email copy, with the reason each is exempt. */
const EMOJI_EXEMPT_MODULES: readonly { readonly file: string; readonly reason: string }[] = [
  { file: 'in-app-templates.ts', reason: 'in-app notification copy, not an email' },
];

function stripComments(source: string): string {
  return source.replaceAll(/\/\*[\s\S]*?\*\//g, '').replaceAll(/(^|[^:\w'"`\\])\/\/.*$/gm, '$1');
}

function readTemplateSources(): Map<string, string> {
  const sources = new Map<string, string>();
  for (const name of readdirSync(TEMPLATES_DIR)) {
    const isSource = /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name);
    if (isSource) {
      sources.set(name, stripComments(readFileSync(join(TEMPLATES_DIR, name), 'utf8')));
    }
  }
  return sources;
}

function buildScanSet(sources: Map<string, string>): Map<string, string> {
  const scanSet = new Map(sources);
  scanSet.delete(KIT_MODULE);
  return scanSet;
}

function valueImportsOf(source: string): string[] {
  return [...source.matchAll(VALUE_IMPORT)].map((match) => `${match[1] ?? ''}.tsx`);
}

/** Modules that reach the kit through value imports: the fixpoint seeded with the kit. */
function modulesReachingKit(sources: ReadonlyMap<string, string>): Set<string> {
  const reaching = new Set<string>([KIT_MODULE]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const [name, source] of sources) {
      if (!reaching.has(name) && valueImportsOf(source).some((dep) => reaching.has(dep))) {
        reaching.add(name);
        grew = true;
      }
    }
  }
  return reaching;
}

function unreachedEmailModules(sources: ReadonlyMap<string, string>): string[] {
  const reaching = modulesReachingKit(sources);
  return [...sources]
    .filter(([name, source]) => name.endsWith('.tsx') && EMAIL_COMPONENT_EXPORT.test(source))
    .map(([name]) => name)
    .filter((name) => !reaching.has(name));
}

/** Exempt modules that are missing or no longer carry a pictographic character. */
function deadEmojiExemptions(
  entries: readonly { readonly file: string }[],
  sources: ReadonlyMap<string, string>
): string[] {
  return entries
    .filter((entry) => !PICTOGRAPHIC.test(sources.get(entry.file) ?? ''))
    .map((entry) => entry.file);
}

function isEmojiExempt(name: string): boolean {
  return EMOJI_EXEMPT_MODULES.some((entry) => entry.file === name);
}

function collectPictographicLines(name: string, source: string): string[] {
  let code = source;
  for (const entry of EMOJI_ALLOWLIST) {
    if (entry.file === name) code = code.replaceAll(entry.literal, '');
  }
  return code
    .split('\n')
    .filter((line) => PICTOGRAPHIC.test(line))
    .map((line) => line.trim());
}

const sources = readTemplateSources();
const scanSet = buildScanSet(sources);

describe('email kit adoption', () => {
  it('scans every template source (anti-vacuity)', () => {
    expect(scanSet.size).toBeGreaterThanOrEqual(MIN_SCAN_SET_SIZE);
    for (const name of ANTI_VACUITY_FILES) {
      expect(scanSet.has(name), `${name} is in the scan set`).toBe(true);
    }
  });

  it('keeps the kit itself out of the scan set', () => {
    expect(scanSet.has('email-kit.tsx')).toBe(false);
  });

  describe.each([...scanSet.keys()].sort())('%s', (name) => {
    const source = scanSet.get(name) ?? '';

    it.each(FORBIDDEN_PATTERNS)('has no $name', ({ pattern }) => {
      expect(source).not.toMatch(pattern);
    });

    it('builds no frame or heading outside the kit', () => {
      expect(source).not.toMatch(FRAME_ELEMENT);
    });

    it('has no emoji outside the allowlisted copy', () => {
      const lines = isEmojiExempt(name) ? [] : collectPictographicLines(name, source);
      expect(lines).toEqual([]);
    });
  });

  it('passes only the site origin as baseUrl from the registry', () => {
    const registry = sources.get(REGISTRY_MODULE) ?? '';
    expect(registry).toMatch(/\bbaseUrl: BASE_URL\b/);
    expect(registry).not.toMatch(REGISTRY_BASE_URL_NOT_ORIGIN);
  });

  it('routes every exported email component through the kit', () => {
    expect(unreachedEmailModules(sources)).toEqual([]);
  });

  describe('scanner self-checks', () => {
    it.each([
      ['a plain CTA label', "ctaLabel: 'Add 📅 to calendar'"],
      ['a ternary CTA label', "ctaLabel={ready ? 'Review proposal 📅' : 'View proposal'}"],
      ['a braced template literal label', 'ctaLabel={`Add to calendar 📅`}'],
      ['a heading through a local wrapper', '<NoteCallout heading="🎁 Gift">x</NoteCallout>'],
      ['button text', '<PrimaryButton href={url}>Go 📅</PrimaryButton>'],
    ])('flags an emoji in %s', (_shape, snippet) => {
      expect(collectPictographicLines('unlisted.tsx', snippet)).toHaveLength(1);
    });

    it.each([
      ['a plain label', "ctaLabel: 'View project →'"],
      ['a ternary label', "ctaLabel={ready ? 'Review →' : 'View proposal →'}"],
      ['a braced template literal label', 'ctaLabel={`View ${name} →`}'],
      ['button text', '<PrimaryButton href={url}>View →</PrimaryButton>'],
    ])('flags a trailing arrow glyph in %s', (_shape, snippet) => {
      expect(snippet).toMatch(ARROW_BEFORE_DELIMITER);
    });

    it('keeps every emoji allowlist entry live', () => {
      for (const entry of EMOJI_ALLOWLIST) {
        expect(sources.get(entry.file) ?? '', `${entry.file}: ${entry.literal}`).toContain(
          entry.literal
        );
        expect(entry.reason).not.toBe('');
      }
    });

    it('keeps every emoji-exempt module live', () => {
      expect(deadEmojiExemptions(EMOJI_EXEMPT_MODULES, sources)).toEqual([]);
      for (const entry of EMOJI_EXEMPT_MODULES) expect(entry.reason).not.toBe('');
    });

    it('flags an exempt-module entry whose file is missing', () => {
      expect(deadEmojiExemptions([{ file: 'no-such-module.ts' }], sources)).toEqual([
        'no-such-module.ts',
      ]);
    });

    it('flags a pill style or label identifier but not unrelated names', () => {
      expect('const successPillStyle = {}').toMatch(PILL_IDENTIFIER);
      expect('pillLabel: x').toMatch(PILL_IDENTIFIER);
      expect('const chipRow = {}').not.toMatch(PILL_IDENTIFIER);
      expect('const fill = 1').not.toMatch(PILL_IDENTIFIER);
    });

    it('flags a non-origin shell baseUrl but not the origin prop', () => {
      expect('baseUrl={applyUrl}').toMatch(SHELL_BASE_URL_NOT_ORIGIN);
      expect('baseUrl="https://example.com"').toMatch(SHELL_BASE_URL_NOT_ORIGIN);
      expect('baseUrl={baseUrl}').not.toMatch(SHELL_BASE_URL_NOT_ORIGIN);
      expect('baseUrl={props.baseUrl}').not.toMatch(SHELL_BASE_URL_NOT_ORIGIN);
    });

    it('flags a registry baseUrl that is not the bare origin', () => {
      expect('baseUrl: `${BASE_URL}/expert/apply`,').toMatch(REGISTRY_BASE_URL_NOT_ORIGIN);
      expect("baseUrl: BASE_URL + '/x',").toMatch(REGISTRY_BASE_URL_NOT_ORIGIN);
      expect('baseUrl: d.applyUrl,').toMatch(REGISTRY_BASE_URL_NOT_ORIGIN);
      expect('{ baseUrl, x }').toMatch(REGISTRY_BASE_URL_NOT_ORIGIN);
      expect('baseUrl: BASE_URL,').not.toMatch(REGISTRY_BASE_URL_NOT_ORIGIN);
      expect('baseUrl: BASE_URL }').not.toMatch(REGISTRY_BASE_URL_NOT_ORIGIN);
    });

    it('flags a frame element but not the kit title', () => {
      expect('<Html lang="en">').toMatch(FRAME_ELEMENT);
      expect('<Heading>x</Heading>').toMatch(FRAME_ELEMENT);
      expect('<Title>x</Title>').not.toMatch(FRAME_ELEMENT);
    });

    it('marks an email component with no kit import as unreached', () => {
      const synthetic = new Map([
        [KIT_MODULE, 'export const k = 1;'],
        ['x.tsx', "import { a } from './helper.js';\nexport function XEmail() {}"],
        ['helper.tsx', 'export const a = 1;'],
        ['y.tsx', "import { EmailShell } from './email-kit.js';\nexport function YEmail() {}"],
        ['z.tsx', "import { YEmail } from './y.js';\nexport function ZEmail() {}"],
        ['t.tsx', "import type { K } from './email-kit.js';\nexport function TEmail() {}"],
      ]);
      expect(unreachedEmailModules(synthetic).sort()).toEqual(['t.tsx', 'x.tsx']);
    });

    it('ignores forbidden words that only appear in comments', () => {
      const stripped = stripComments('// Callout is gone\n/* linear-gradient */\nconst a = 1;');
      expect(stripped).not.toMatch(/Callout|linear-gradient/);
    });
  });
});
