/**
 * BAL-715 — the v4 home's social proof: the client-logo strip and the testimonial cards.
 *
 * Logos are local files under `public/marketing/logos/` (slug = the logo's alt text, kebab-cased),
 * so `next.config.js` needs no `images` host. `width`/`height` are each file's intrinsic pixel
 * size; `displayHeight` is the rendered CSS height from the design reference
 * (`.claude/design-references/marketing-home-v4.html`), with the width following the aspect ratio.
 *
 * Quotes are VERBATIM from the reference, including the leading "…" and "Balo connect you" in
 * the Audata quote and the curly apostrophes. `proof-data.test.ts` compares every quote, name
 * and company against the reference's text.
 */

export interface ProofLogo {
  readonly src: string;
  readonly alt: string;
  readonly width: number;
  readonly height: number;
  readonly displayHeight: number;
}

export interface ClientLogo extends ProofLogo {
  readonly slug: string;
}

export interface Testimonial {
  readonly id: string;
  readonly quote: string;
  readonly name: string;
  readonly company: string;
  readonly chip: string;
  readonly logo: ProofLogo;
}

const LOGO_BASE = '/marketing/logos';

export const CLIENT_LOGOS: readonly ClientLogo[] = [
  {
    slug: 'leap-legal-software',
    alt: 'LEAP Legal Software',
    src: `${LOGO_BASE}/leap-legal-software.svg`,
    width: 154,
    height: 46,
    displayHeight: 30,
  },
  {
    slug: 'scolicare',
    alt: 'ScoliCare',
    src: `${LOGO_BASE}/scolicare.png`,
    width: 537,
    height: 139,
    displayHeight: 30,
  },
  {
    slug: 'solatube',
    alt: 'Solatube',
    src: `${LOGO_BASE}/solatube.png`,
    width: 762,
    height: 118,
    displayHeight: 24,
  },
  {
    slug: 'matilda-education',
    alt: 'Matilda Education',
    src: `${LOGO_BASE}/matilda-education.png`,
    width: 375,
    height: 141,
    displayHeight: 34,
  },
  {
    slug: 'deliver',
    alt: 'DELIVER',
    src: `${LOGO_BASE}/deliver.png`,
    width: 693,
    height: 82,
    displayHeight: 19,
  },
  {
    slug: 'daughters-of-tomorrow',
    alt: 'Daughters of Tomorrow',
    src: `${LOGO_BASE}/daughters-of-tomorrow.png`,
    width: 378,
    height: 83,
    displayHeight: 30,
  },
];

export const TESTIMONIALS: readonly Testimonial[] = [
  {
    id: 'zepto',
    quote:
      'If you’re a leader looking to get more out of your Salesforce investment, look no further.',
    name: 'David M.',
    company: 'Zepto',
    chip: 'Sales Cloud project',
    logo: {
      src: `${LOGO_BASE}/zepto.png`,
      alt: 'Zepto',
      width: 594,
      height: 140,
      displayHeight: 26,
    },
  },
  {
    id: 'leap-legal-software',
    quote:
      'They made what could have been quite a complex project feel straightforward and well managed from start to finish.',
    name: 'Chris C.',
    company: 'LEAP Legal Software',
    chip: '~30 objects archived, zero downtime',
    logo: {
      src: `${LOGO_BASE}/leap-legal-software.svg`,
      alt: 'LEAP Legal Software',
      width: 154,
      height: 46,
      displayHeight: 28,
    },
  },
  {
    id: 'valor-real-estate-partners',
    quote:
      'Erkan came in, got up to speed quickly, and put together a well-thought-out architecture that has held up in production without a single issue.',
    name: 'Qiong X.',
    company: 'Valor Real Estate Partners (UK)',
    chip: 'Live in 4 weeks',
    logo: {
      src: `${LOGO_BASE}/valor-real-estate-partners.png`,
      alt: 'Valor Real Estate Partners',
      width: 462,
      height: 140,
      displayHeight: 30,
    },
  },
  {
    id: 'audata',
    quote:
      '…bringing in experts to help you nail your SF implementation can involve huge project timelines and endless billable hours. Balo connect you with a highly vetted SF expert and you simply pay them for the work they do.',
    name: 'Keegan B.',
    company: 'CEO, Audata',
    chip: 'Critical fix in under 15 minutes',
    logo: {
      src: `${LOGO_BASE}/audata.png`,
      alt: 'Audata',
      width: 751,
      height: 135,
      displayHeight: 22,
    },
  },
  {
    id: 'cornerstone-medical-recruitment',
    quote:
      'The expert came in sharp. They knew the product deeply, asked the right questions and worked through the layers without needing hand-holding.',
    name: 'Steve C.',
    company: 'Cornerstone Medical Recruitment',
    chip: 'Marketing Cloud Personalization',
    logo: {
      src: `${LOGO_BASE}/cornerstone-medical-recruitment.png`,
      alt: 'Cornerstone Medical Recruitment',
      width: 750,
      height: 123,
      displayHeight: 24,
    },
  },
];
