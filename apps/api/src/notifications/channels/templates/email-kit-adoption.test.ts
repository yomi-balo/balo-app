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

const LABEL_LITERAL = /\b(ctaLabel|label|calloutHeading)\s*[:=]\s*(['"`])([^'"`\n]*)\2/g;
const NOTICE_HEADING = /<Notice\b[^<>]*\bheading=(?:\{\s*)?(['"`])([^'"`\n]*)\1/g;
const BUTTON_TEXT = /<(?:PrimaryButton|SecondaryButton)\b[^<>]*>([^<]*)</g;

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

function collectPictographicLabels(source: string): string[] {
  const offenders: string[] = [];
  for (const match of source.matchAll(LABEL_LITERAL)) {
    if (PICTOGRAPHIC.test(match[3] ?? '')) offenders.push(match[0]);
  }
  for (const match of source.matchAll(NOTICE_HEADING)) {
    if (PICTOGRAPHIC.test(match[2] ?? '')) offenders.push(match[0]);
  }
  for (const match of source.matchAll(BUTTON_TEXT)) {
    if (PICTOGRAPHIC.test(match[1] ?? '')) offenders.push(match[0]);
  }
  return offenders;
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

    it('has no emoji in CTA labels, notice headings or button text', () => {
      expect(collectPictographicLabels(source)).toEqual([]);
    });
  });

  describe('scanner self-checks', () => {
    it('flags an emoji in a CTA label literal', () => {
      expect(collectPictographicLabels("ctaLabel: 'Add 📅 to calendar'")).toHaveLength(1);
    });

    it('flags an emoji in a Notice heading and in button text', () => {
      expect(collectPictographicLabels('<Notice heading="🎁 Gift">x</Notice>')).toHaveLength(1);
      expect(
        collectPictographicLabels('<PrimaryButton href={url}>Go 📅</PrimaryButton>')
      ).toHaveLength(1);
    });

    it('flags a trailing arrow glyph', () => {
      expect("ctaLabel: 'View project →'").toMatch(ARROW_BEFORE_DELIMITER);
    });

    it('ignores forbidden words that only appear in comments', () => {
      const stripped = stripComments('// Callout is gone\n/* linear-gradient */\nconst a = 1;');
      expect(stripped).not.toMatch(/Callout|linear-gradient/);
    });
  });
});
