/** Pure seed inputs shared with the offline Bubble planner. No client or schema imports. */
export { PRODUCT_CATEGORIES, SALESFORCE_PRODUCT_ALIASES } from './salesforce-taxonomy';

export function slugify(name: string): string {
  return name
    .toLowerCase()
    .replaceAll(/[()]/g, '')
    .replaceAll(/[&/]/g, '-')
    .replaceAll(/\s+/g, '-')
    .replaceAll(/-+/g, '-')
    .replaceAll(/^-|-$/g, '');
}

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
