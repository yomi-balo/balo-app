import type { MigratedExpertInput } from '@balo/db';
import {
  CERT_CATEGORIES,
  INDUSTRIES,
  LANGUAGES,
  PRODUCT_CATEGORIES,
  SALESFORCE_PRODUCT_ALIASES,
  SALESFORCE_SUPPORT_TYPES,
  slugify,
} from '@balo/db/expert-taxonomy';
import {
  EXPERT_INDUSTRIES_MAX,
  EXPERT_LANGUAGES_MAX,
  PROFICIENCY_SCALE,
} from '@balo/shared/experts';
import { MAX_TAXONOMY_LABEL_SCAN, normalizeTaxonomyLabel } from '@balo/shared/project-requests';
import type { LandedRecord } from '../contract';

type Taxonomy = MigratedExpertInput['taxonomy'];
type Issue = (code: string) => void;
type Index = Map<string, Set<string>>;

function label(value: unknown): string {
  return typeof value === 'string'
    ? value.normalize('NFKC').trim().toLowerCase().replaceAll(/\s+/g, ' ')
    : '';
}

function productLabel(value: unknown): string {
  const key = label(value);
  // The search normaliser deliberately truncates long labels. Never match a truncated input.
  return key.length > MAX_TAXONOMY_LABEL_SCAN ? '' : normalizeTaxonomyLabel(key);
}

function register(index: Index, key: string, ...labels: string[]): void {
  for (const name of labels) {
    const folded = label(name);
    const matches = index.get(folded) ?? new Set<string>();
    matches.add(key);
    index.set(folded, matches);
  }
}

const products: Index = new Map();
const credentials: Index = new Map();
const credentialReasons = new Map<string, string>();
const languages: Index = new Map();
const industries: Index = new Map();
const supports: Index = new Map();
for (const [, , names] of PRODUCT_CATEGORIES) {
  for (const name of names) {
    const slug = slugify(name);
    const aliases = SALESFORCE_PRODUCT_ALIASES[slug]?.altNames ?? [];
    register(products, slug, slug, productLabel(name), ...aliases.map(productLabel));
  }
}
for (const [, , entries] of CERT_CATEGORIES) {
  for (const entry of entries) {
    const [name, slug] = typeof entry === 'string' ? [entry, slugify(entry)] : entry;
    register(credentials, slug, name, slug);
    // Only seeded names can enter diagnostics. Never slugify arbitrary source labels.
    credentialReasons.set(label(name), 'certification_ambiguous_' + slugify(name));
  }
}
for (const [name, code] of LANGUAGES) register(languages, code, name, code);
for (const name of INDUSTRIES) register(industries, slugify(name), name, slugify(name));
for (const [name, slug] of SALESFORCE_SUPPORT_TYPES) register(supports, slug, name, slug);

function lookup(index: Index, key: string, kind: string, issue: Issue): string | undefined {
  const matches = index.get(key);
  if (matches?.size === 1) return [...matches][0];
  if (index === credentials && matches && matches.size > 1) {
    const reason = credentialReasons.get(key);
    if (reason) issue(reason);
  }
  issue(kind + (matches ? '_ambiguous' : '_unmapped'));
  return undefined;
}

function values(value: unknown, kind: string, issue: Issue): unknown[] {
  if (value == null) return [];
  if (Array.isArray(value)) return value;
  issue(kind + '_invalid_list');
  return [];
}

function mapList(index: Index, raw: unknown, kind: string, issue: Issue): string[] {
  const found = new Set<string>();
  for (const value of values(raw, kind, issue)) {
    const key = lookup(index, label(value), kind, issue);
    if (!key) continue;
    if (found.has(key)) issue(kind + '_duplicate');
    found.add(key);
  }
  return [...found].sort((a, b) => a.localeCompare(b, 'en'));
}

// Current Bubble options display an index. A title is separate metadata, and the
// target title for 1 even differs. Never infer an index from a title or array order.
function candidateScore(raw: unknown): number | undefined {
  return PROFICIENCY_SCALE.find(
    ({ value }) => value >= 0 && value <= 10 && (value === raw || String(value) === raw)
  )?.value;
}

function checkProductStatus(p: LandedRecord['payload'], flag: Issue): void {
  const state = label(p.Status);
  if (p.Status == null || p.Status === '') flag('product_status_missing');
  else if (state === 'to assess') flag('product_to_assess');
  else if (state === 'locked') flag('product_locked_unresolved');
  else if (state !== 'completed') flag('product_status_unmapped');
}

function productScores(p: LandedRecord['payload'], productSlug: string | undefined, flag: Issue) {
  const result: Taxonomy['competencies'][number][] = [];
  const selected = mapList(supports, p['Support Types'], 'support_type', flag);
  for (const [name, supportSlug] of SALESFORCE_SUPPORT_TYPES) {
    const raw = p['Score: ' + name];
    const proficiency = candidateScore(raw);
    if (proficiency === undefined) {
      if (raw == null || raw === '') flag('score_missing_' + supportSlug);
      flag('score_unmapped');
      flag('score_unmapped_' + supportSlug);
      continue;
    }
    if (p['Support Types'] != null && !selected.includes(supportSlug) && proficiency !== 0)
      flag('support_score_conflict');
    if (productSlug) result.push({ productSlug, supportSlug, proficiency });
  }
  return result;
}

function competencies(rows: LandedRecord[], uid: string, issue: Issue): Taxonomy['competencies'] {
  const result: Taxonomy['competencies'][number][] = [];
  const seen = new Set<string>();
  const problems = new Set<string>();
  const flag = (code: string) => {
    problems.add(code);
  };
  for (const { payload: p } of rows) {
    if (p.User != null && p.User !== uid) flag('product_user_conflict');
    checkProductStatus(p, flag);
    const productSlug = lookup(products, productLabel(p.Product), 'product', flag);
    if (productSlug && seen.has(productSlug)) flag('product_duplicate');
    if (productSlug) seen.add(productSlug);
    result.push(...productScores(p, productSlug, flag));
  }
  if (seen.size > 50) flag('product_limit');
  for (const code of problems) issue(code);
  // Avoid exposing a partial matrix even in the synthetic preview.
  return problems.size ? [] : result;
}

function languageRows(rows: LandedRecord[], issue: Issue): Taxonomy['languages'] {
  const result: Taxonomy['languages'][number][] = [];
  const seen = new Set<string>();
  for (const { payload: p } of rows) {
    const code = lookup(languages, label(p.Language), 'language', issue);
    const proficiency = label(p.Proficiency);
    if (
      proficiency !== 'beginner' &&
      proficiency !== 'intermediate' &&
      proficiency !== 'advanced' &&
      proficiency !== 'native'
    ) {
      issue('language_proficiency_unmapped');
      continue;
    }
    if (!code) continue;
    if (seen.has(code)) {
      issue('language_duplicate');
      continue;
    }
    seen.add(code);
    result.push({ code, proficiency });
  }
  if (result.length > EXPERT_LANGUAGES_MAX) issue('language_limit');
  return result;
}

function group(
  rows: LandedRecord[],
  key: string,
  owners: Set<string>,
  issue: Issue
): Map<string, Map<string, LandedRecord>> {
  const groups = new Map<string, Map<string, LandedRecord>>();
  for (const row of rows) {
    const owner = row.payload[key];
    if (typeof owner !== 'string' || !owners.has(owner)) {
      issue(key === 'User' ? 'orphan_language' : 'orphan_product');
      continue;
    }
    const bucket = groups.get(owner) ?? new Map<string, LandedRecord>();
    bucket.set(row.bubbleId, row);
    groups.set(owner, bucket);
  }
  return groups;
}

function linked(
  raw: unknown,
  bucket: Map<string, LandedRecord> | undefined,
  kind: string,
  issue: Issue
): LandedRecord[] {
  const ids = values(raw, kind, issue);
  const rows: LandedRecord[] = [];
  for (const id of ids) {
    const row = typeof id === 'string' ? bucket?.get(id) : undefined;
    if (row) rows.push(row);
  }
  if (
    rows.length !== ids.length ||
    new Set(ids).size !== ids.length ||
    ids.length !== (bucket?.size ?? 0)
  ) {
    issue(kind + '_link_conflict');
    return [];
  }
  return rows;
}

/** The committed option types point at product records by profile and language records by user.
 * Require the list and back-reference to agree. Ignore denormalised search captions. */
export function taxonomyIndex(
  source: {
    experts: LandedRecord[];
    users: LandedRecord[];
    expertise: LandedRecord[];
    languages: LandedRecord[];
  },
  report: Issue
): (profile: LandedRecord, uid: string, issue: Issue) => Taxonomy {
  const byProfile = group(
    source.expertise,
    'Profile: Expert',
    new Set(source.experts.map((e) => e.bubbleId)),
    report
  );
  const byUser = group(
    source.languages,
    'User',
    new Set(source.users.map((u) => u.bubbleId)),
    report
  );
  return (profile: LandedRecord, uid: string, issue: Issue): Taxonomy => {
    const p = profile.payload;
    const productRows = linked(
      p['Product Expertise'],
      byProfile.get(profile.bubbleId),
      'product',
      issue
    );
    const spoken = linked(p.Languages, byUser.get(uid), 'language', issue);
    const certificationSlugs = mapList(credentials, p.Certifications, 'certification', issue);
    const industrySlugs = mapList(industries, p['Industry Expertise'], 'industry', issue);
    if (industrySlugs.length > EXPERT_INDUSTRIES_MAX) issue('industry_limit');
    if (certificationSlugs.length > 100) issue('certification_limit');
    return {
      competencies: competencies(productRows, uid, issue),
      languages: languageRows(spoken, issue),
      certificationSlugs,
      industrySlugs,
    };
  };
}
