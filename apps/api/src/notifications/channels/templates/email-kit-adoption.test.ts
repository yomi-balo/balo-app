import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const TEMPLATES_DIR = dirname(fileURLToPath(import.meta.url));

const KIT_MODULES = [
  'email-kit',
  'project-status-email',
  'notice-shell',
  'case-billing-emails',
  'party-domain-join',
] as const;

const KIT_IMPORT = new RegExp(
  `^import\\s(?!type\\b)[^;]*from '\\./(${KIT_MODULES.join('|')})\\.js'`,
  'm'
);

const MODULE_DEFINERS = new Set(
  KIT_MODULES.filter((name) => name !== 'email-kit').map((name) => `${name}.tsx`)
);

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
];

const MIN_SCAN_SET_SIZE = 35;

const ARROW_BEFORE_DELIMITER = /→\s*['"`<]/;

const FORBIDDEN_PATTERNS: readonly { readonly name: string; readonly pattern: RegExp }[] = [
  { name: 'linear-gradient', pattern: /linear-gradient/ },
  {
    name: 'legacy component or pill prop',
    pattern:
      /\b(StatusPill|LogoRow|Callout|SmallHero|SupportFooter|MeetingWhenBlock|statusPillBase|pillLabel|pillStyle|pillTone)\b/,
  },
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
  const scanSet = new Map<string, string>();
  for (const [name, source] of sources) {
    const inScope = KIT_IMPORT.test(source) || MODULE_DEFINERS.has(name);
    if (name !== 'email-kit.tsx' && inScope) {
      scanSet.set(name, source);
    }
  }
  return scanSet;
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
  it('scans every kit consumer (anti-vacuity)', () => {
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

    it('has no emoji outside the allowlisted copy', () => {
      expect(collectPictographicLines(name, source)).toEqual([]);
    });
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

    it('ignores forbidden words that only appear in comments', () => {
      const stripped = stripComments('// Callout is gone\n/* linear-gradient */\nconst a = 1;');
      expect(stripped).not.toMatch(/Callout|linear-gradient/);
    });
  });
});
