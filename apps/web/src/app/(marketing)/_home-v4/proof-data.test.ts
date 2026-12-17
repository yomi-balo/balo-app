import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { CLIENT_LOGOS, TESTIMONIALS } from './proof-data';

const REFERENCE_PATH = path.resolve(
  __dirname,
  '../../../../../../.claude/design-references/marketing-home-v4.html'
);
const PUBLIC_DIR = path.resolve(__dirname, '../../../../public');

const reference = readFileSync(REFERENCE_PATH, 'utf8');

/** Text of every testimonial card in the reference, in order: `{ quote, name, company, chip }`. */
function parseReferenceCards(): { quote: string; name: string; company: string; chip: string }[] {
  const cardPattern =
    /<p style="margin: 0; font-size: 18px[^"]*">([^<]+)<\/p>[\s\S]*?<div style="font-size: 15px; font-weight: 600">([^<]+)<\/div><div style="font-size: 14px; color: #5B6475">([^<]+)<\/div><\/div>\s*<span[^>]*>([^<]+)<\/span>/g;
  return [...reference.matchAll(cardPattern)].map(([, quote, name, company, chip]) => ({
    quote: quote ?? '',
    name: name ?? '',
    company: company ?? '',
    chip: chip ?? '',
  }));
}

describe('proof-data', () => {
  it('has the six strip logos and five testimonials in the reference order', () => {
    expect(CLIENT_LOGOS.map((l) => l.slug)).toEqual([
      'leap-legal-software',
      'scolicare',
      'solatube',
      'matilda-education',
      'deliver',
      'daughters-of-tomorrow',
    ]);
    expect(TESTIMONIALS.map((t) => t.id)).toEqual([
      'zepto',
      'leap-legal-software',
      'valor-real-estate-partners',
      'audata',
      'cornerstone-medical-recruitment',
    ]);
  });

  it('keeps every quote, name, company and chip equal to the reference text', () => {
    const cards = parseReferenceCards();
    expect(cards).toHaveLength(TESTIMONIALS.length);
    expect(
      TESTIMONIALS.map(({ quote, name, company, chip }) => ({ quote, name, company, chip }))
    ).toEqual(cards);
  });

  it('keeps the Audata quote verbatim, including its leading ellipsis and grammar', () => {
    const audata = TESTIMONIALS.find((t) => t.id === 'audata');
    expect(audata?.quote.startsWith('…bringing in experts')).toBe(true);
    expect(audata?.quote).toContain('Balo connect you with a highly vetted SF expert');
  });

  it('uses the curly apostrophe in the Zepto quote', () => {
    expect(TESTIMONIALS[0]?.quote).toContain('you’re');
  });

  it('serves every logo from /marketing/logos/ and the file exists in public/', () => {
    const logos = [...CLIENT_LOGOS, ...TESTIMONIALS.map((t) => t.logo)];
    for (const logo of logos) {
      expect(logo.src.startsWith('/marketing/logos/')).toBe(true);
      expect(existsSync(path.join(PUBLIC_DIR, logo.src))).toBe(true);
      expect(logo.width).toBeGreaterThan(0);
      expect(logo.height).toBeGreaterThan(0);
      expect(logo.displayHeight).toBeGreaterThan(0);
      expect(logo.alt.length).toBeGreaterThan(0);
    }
  });

  it('names each logo file after its alt text, kebab-cased', () => {
    for (const logo of CLIENT_LOGOS) {
      const stem = path.basename(logo.src, path.extname(logo.src));
      expect(stem).toBe(logo.alt.toLowerCase().replaceAll(/[^a-z0-9]+/g, '-'));
      expect(logo.slug).toBe(stem);
    }
  });

  it('uses the reference display heights for the strip', () => {
    expect(CLIENT_LOGOS.map((l) => l.displayHeight)).toEqual([30, 30, 24, 34, 19, 30]);
  });

  it('has unique testimonial ids', () => {
    expect(new Set(TESTIMONIALS.map((t) => t.id)).size).toBe(TESTIMONIALS.length);
  });
});
