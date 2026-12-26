import { eq } from 'drizzle-orm';
import { SALESFORCE_SEED_REQUEST_STARTERS } from '@balo/shared/project-requests';
import type { Database } from '../client';
import * as schema from '../schema';
import { PRODUCT_CATEGORIES, SALESFORCE_PRODUCT_ALIASES } from './salesforce-taxonomy';
import {
  seedProductAliasesForVertical,
  seedProjectTagsForVertical,
  seedTaxonomyForVertical,
  slugify,
} from './taxonomy-seed';

/**
 * Reference data every environment needs (verticals, taxonomy, certifications, languages,
 * industries). Writes no users or experts: mock fixtures live in `seed-dev-fixtures.ts`.
 * `seedReference` takes the `db` to write through and opens no connection.
 */

/**
 * Project-type tags — 19 values across 4 groups (BAL-259). Vertical-scoped,
 * seeded for Salesforce. [groupName, groupSlug, tagNames[]].
 */
export const PROJECT_TAG_GROUPS: Array<[string, string, string[]]> = [
  [
    'Foundational',
    'foundational',
    [
      'New Salesforce Implementation',
      'Org Merge / Consolidation',
      'Data Migration / Data Cleanup',
      'Third-Party Tool Integration',
    ],
  ],
  [
    'Enhancement & expansion',
    'enhancement-expansion',
    [
      'Feature Enhancement / Customization',
      'Product / Cloud Expansion',
      'Mobile Experience Setup / Improvement',
      'AppExchange App / Custom App Build',
    ],
  ],
  [
    'Optimization',
    'optimization',
    [
      'System Cleanup / Optimization',
      'Salesforce Health Check / Audit',
      'Automation Setup',
      'Reporting / Dashboard Setup',
      'Security Review / Access Setup',
    ],
  ],
  [
    'Enablement & support',
    'enablement-support',
    [
      'Strategy / Best Practices Advisory',
      'User Onboarding / Training',
      'Managed Services / Ongoing Support',
      'Regulatory / Compliance Projects',
      'Recruitment / Interview Support',
      'Quality Assurance / Testing Support',
    ],
  ],
];

/**
 * Support types are PER-VERTICAL data. Each vertical can carry its own dimensions
 * without slug collisions thanks to the composite (vertical_id, slug) unique on
 * support_types. [name, slug][]
 */
export const SALESFORCE_SUPPORT_TYPES: Array<[string, string]> = [
  ['Technical Fix / Support', 'technical-fix-support'],
  ['Architecture / Integrations', 'architecture-integrations'],
  ['Strategy / Best Practices', 'strategy-best-practices'],
  ['Platform Training', 'platform-training'],
];

/** [categoryName, categorySlug, certEntries[]] — cert entry is name or [name, slug] for collisions */
export const CERT_CATEGORIES: Array<[string, string, Array<string | [string, string]>]> = [
  [
    'Associate',
    'associate',
    ['AI Associate', 'Marketing Associate', 'Salesforce Associate', 'MuleSoft Associate'],
  ],
  [
    'Salesforce Administrator',
    'salesforce-administrator',
    [
      'Administrator',
      'Advanced Administrator',
      ['AI Specialist', 'ai-specialist-admin'],
      ['Business Analyst', 'business-analyst-admin'],
      'CPQ Specialist',
      ['Marketing Cloud Administrator', 'marketing-cloud-administrator-admin'],
      ['Platform App Builder', 'platform-app-builder-admin'],
      'Slack Administrator',
    ],
  ],
  [
    'Salesforce Architect',
    'salesforce-architect',
    [
      'Application Architect',
      'B2B Solution Architect',
      'B2C Commerce Architect',
      'B2C Solution Architect',
      'Catalyst Specialist',
      'Data Architect',
      'Development Lifecycle and Deployment Architect',
      'Heroku Architect',
      'Identity and Access Management Architect',
      'Integration Architect',
      'MuleSoft Integration Architect I',
      'MuleSoft Platform Architect I',
      'Sharing and Visibility Architect',
      'System Architect',
      'Technical Architect',
      ['AI Specialist', 'ai-specialist-architect'],
    ],
  ],
  [
    'Salesforce Consultant',
    'salesforce-consultant',
    [
      'CRM Analytics and Einstein Discovery Consultant',
      'Data Cloud Consultant',
      'Education Cloud Consultant',
      'Experience Cloud Consultant',
      'Field Service Consultant',
      'Nonprofit Cloud Consultant',
      'OmniStudio Consultant',
      'Sales Cloud Consultant',
      'Service Cloud Consultant',
      'Slack Consultant',
      ['Business Analyst', 'business-analyst-consultant'],
      ['Marketing Cloud Account Engagement Consultant', 'mc-account-engagement-consultant'],
    ],
  ],
  [
    'Salesforce Designer',
    'salesforce-designer',
    ['Strategy Designer', 'User Experience (UX) Designer'],
  ],
  [
    'Salesforce Developer',
    'salesforce-developer',
    [
      'B2C Commerce Developer',
      'Hyperautomation Specialist',
      'Industries CPQ Developer',
      'JavaScript Developer I',
      ['Marketing Cloud Developer', 'marketing-cloud-developer-dev'],
      'MuleSoft Developer I',
      'MuleSoft Developer II',
      'OmniStudio Developer',
      'Platform Developer I',
      'Platform Developer II',
      'Slack Developer',
      ['AI Specialist', 'ai-specialist-developer'],
      ['Platform App Builder', 'platform-app-builder-developer'],
    ],
  ],
  [
    'Salesforce Marketer',
    'salesforce-marketer',
    [
      [
        'Marketing Cloud Account Engagement Consultant',
        'mc-account-engagement-consultant-marketer',
      ],
      'Marketing Cloud Account Engagement Specialist',
      'Marketing Cloud Consultant',
      'Marketing Cloud Email Specialist',
      ['Marketing Cloud Administrator', 'marketing-cloud-administrator-marketer'],
      ['Marketing Cloud Developer', 'marketing-cloud-developer-marketer'],
    ],
  ],
  ['Sales Professional', 'sales-professional', ['Sales Representative']],
  [
    'Tableau',
    'tableau',
    [
      'Tableau Desktop Specialist',
      'Tableau Certified Data Analyst',
      'Tableau Server Certified Associate',
      'Tableau Certified Consultant',
      'Tableau Certified Architect',
    ],
  ],
];

export const LANGUAGES: Array<[string, string, string]> = [
  ['English', 'en', '🇬🇧'],
  ['French', 'fr', '🇫🇷'],
  ['Spanish', 'es', '🇪🇸'],
  ['Italian', 'it', '🇮🇹'],
  ['German', 'de', '🇩🇪'],
  ['Korean', 'ko', '🇰🇷'],
  ['Chinese', 'zh', '🇨🇳'],
  ['Russian', 'ru', '🇷🇺'],
  ['Japanese', 'ja', '🇯🇵'],
  ['Hindi', 'hi', '🇮🇳'],
  ['Danish', 'da', '🇩🇰'],
  ['Vietnamese', 'vi', '🇻🇳'],
  ['Portuguese', 'pt', '🇵🇹'],
  ['Polish', 'pl', '🇵🇱'],
  ['Arabic', 'ar', '🇸🇦'],
  ['Filipino', 'fil', '🇵🇭'],
  ['Turkish', 'tr', '🇹🇷'],
];

export const INDUSTRIES = [
  'Agriculture & Mining',
  'Automotive',
  'Communications',
  'Consumer Goods',
  'Education',
  'Energy & Utilities',
  'Engineering',
  'Financial Services',
  'Healthcare & Life Sciences',
  'Manufacturing',
  'Media & Entertainment',
  'Non-profit',
  'Professional Services',
  'Public Sector & Government',
  'Real Estate & Construction',
  'Retail',
  'Technology',
  'Transportation',
  'Travel & Hospitality',
];

/** Salesforce (live) plus the inactive Microsoft and Adobe verticals. The mock `acme` vertical is a dev fixture. */
export const REFERENCE_VERTICALS = [
  {
    name: 'Salesforce',
    slug: 'salesforce',
    description: 'Salesforce ecosystem',
    isActive: true,
  },
  { name: 'Microsoft', slug: 'microsoft', description: 'Microsoft ecosystem', isActive: false },
  { name: 'Adobe', slug: 'adobe', description: 'Adobe ecosystem', isActive: false },
];

/**
 * BAL-726 — seed a vertical's starter suggestions, live and in the given order, but only when the
 * vertical has NO `request_starters` row at all (soft-deleted included). Once staff have touched
 * the list, a re-seed must never bring back a starter they hid, merged or reworded. Migration
 * 0154 seeds the same rows on a database whose vertical already exists.
 */
export async function seedRequestStartersForVertical(
  db: Database,
  verticalId: string,
  starters: readonly { label: string; text: string }[]
): Promise<void> {
  const [existing] = await db
    .select({ id: schema.requestStarters.id })
    .from(schema.requestStarters)
    .where(eq(schema.requestStarters.verticalId, verticalId))
    .limit(1);
  if (existing !== undefined || starters.length === 0) return;

  await db
    .insert(schema.requestStarters)
    .values(
      starters.map((starter, i) => ({
        verticalId,
        label: starter.label,
        starterText: starter.text,
        status: 'live' as const,
        origin: 'seed' as const,
        sortOrder: i,
      }))
    )
    .onConflictDoNothing();
}

/**
 * Seed every reference table. Idempotent (`onConflictDoNothing` throughout) and writes no
 * `users` or `expert_*` rows.
 */
export async function seedReference(db: Database): Promise<void> {
  await db.insert(schema.verticals).values(REFERENCE_VERTICALS).onConflictDoNothing();

  const [salesforceVertical] = await db
    .select()
    .from(schema.verticals)
    .where(eq(schema.verticals.slug, 'salesforce'))
    .limit(1);
  if (!salesforceVertical) {
    throw new Error('Failed to fetch Salesforce vertical after insert');
  }
  const sfId = salesforceVertical.id;

  await seedTaxonomyForVertical(db, sfId, PRODUCT_CATEGORIES, SALESFORCE_SUPPORT_TYPES);
  await seedProductAliasesForVertical(db, sfId, SALESFORCE_PRODUCT_ALIASES);
  await seedProjectTagsForVertical(db, sfId, PROJECT_TAG_GROUPS);
  await seedRequestStartersForVertical(db, sfId, SALESFORCE_SEED_REQUEST_STARTERS);

  await db
    .insert(schema.certificationCategories)
    .values(CERT_CATEGORIES.map(([name, slug], i) => ({ name, slug, sortOrder: i })))
    .onConflictDoNothing();

  const certCats = await db.select().from(schema.certificationCategories);
  const certCatMap = Object.fromEntries(certCats.map((c) => [c.slug, c.id]));

  const certValues = CERT_CATEGORIES.flatMap(([, catSlug, entries]) =>
    entries.map((entry) => {
      const [name, slug] = Array.isArray(entry) ? entry : [entry, slugify(entry)];
      return { name, slug, verticalId: sfId, categoryId: certCatMap[catSlug] };
    })
  );
  await db.insert(schema.certifications).values(certValues).onConflictDoNothing();

  await db
    .insert(schema.languages)
    .values(
      LANGUAGES.map(([name, code, flagEmoji], i) => ({ name, code, flagEmoji, sortOrder: i }))
    )
    .onConflictDoNothing();

  await db
    .insert(schema.industries)
    .values(INDUSTRIES.map((name, i) => ({ name, slug: slugify(name), sortOrder: i })))
    .onConflictDoNothing();
}
