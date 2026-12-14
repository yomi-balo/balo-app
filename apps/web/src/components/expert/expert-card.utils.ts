import type { ReactNode } from 'react';
import { createElement } from 'react';
import { getCountryByCode } from '@/lib/constants/countries';
import type { ExpertCardDistinctions, ExpertiseItem, SkillType } from './expert-card.types';

// ── Deterministic gradient avatar ────────────────────────────────

function hashString(str: string): number {
  let hash = 5381;
  for (let i = 0; i < str.length; i++) {
    hash = ((hash << 5) + hash + str.charCodeAt(i)) & 0x7fffffff;
  }
  return hash;
}

const GRADIENT_PAIRS = [
  { from: 'from-blue-600', to: 'to-violet-600' },
  { from: 'from-emerald-600', to: 'to-cyan-600' },
  { from: 'from-orange-500', to: 'to-rose-500' },
  { from: 'from-violet-600', to: 'to-pink-500' },
  { from: 'from-cyan-600', to: 'to-blue-600' },
  { from: 'from-rose-500', to: 'to-orange-500' },
  { from: 'from-indigo-600', to: 'to-blue-500' },
  { from: 'from-teal-500', to: 'to-emerald-600' },
] as const;

export function getGradientFromId(id: string): { from: string; to: string } {
  return GRADIENT_PAIRS[hashString(id) % GRADIENT_PAIRS.length]!;
}

// ── Skill type labels (for orderBy matching) ────────────────────

export const SKILL_LABELS: Record<SkillType, string> = {
  technical: 'Technical / Dev',
  architecture: 'Architecture & Integrations',
  admin: 'Configuration & Admin',
  strategy: 'Strategy & Consulting',
};

const SKILL_LABELS_LOWER: Record<SkillType, string> = Object.fromEntries(
  Object.entries(SKILL_LABELS).map(([k, v]) => [k, v.toLowerCase()])
) as Record<SkillType, string>;

// ── Expertise builder (support-type slug → SkillType grouping) ───

/** Map support-type slugs to the ExpertCard `SkillType` the pills render. */
const SUPPORT_TYPE_SLUG_MAP: Record<string, SkillType> = {
  'technical-fix-support': 'technical',
  'architecture-integrations': 'architecture',
  'strategy-best-practices': 'strategy',
  'platform-training': 'admin',
};

/**
 * Structural input for `buildExpertise`. Decoupled from `@balo/db` on purpose so
 * this util stays web-only and can be fed by either the profile-settings shape
 * (`ProfileSettingsData['competencies']`) or the search DTO (adapted in the mapper).
 */
export interface ExpertiseCompetencyInput {
  productId: string;
  proficiency: number;
  product: { name: string };
  supportType: { slug: string };
}

/**
 * Group flat expert-competency rows into `ExpertiseItem[]` (one entry per product,
 * carrying its mapped `SkillType`s). Insertion order is preserved, rows with
 * `proficiency <= 0` are skipped, each `SkillType` is deduped per product, and
 * unknown support-type slugs are ignored.
 */
export function buildExpertise(
  competencies: ReadonlyArray<ExpertiseCompetencyInput>
): ExpertiseItem[] {
  const groups = new Map<string, ExpertiseItem>();

  for (const c of competencies) {
    if (c.proficiency <= 0) continue;
    const key = c.productId;
    if (!groups.has(key)) {
      groups.set(key, { product: c.product.name, skills: [] });
    }
    const mapped = SUPPORT_TYPE_SLUG_MAP[c.supportType.slug];
    if (mapped && !groups.get(key)!.skills.includes(mapped)) {
      groups.get(key)!.skills.push(mapped);
    }
  }

  return Array.from(groups.values());
}

// ── Expertise ordering ───────────────────────────────────────────

export function getOrderedExpertise(
  expertise: ExpertiseItem[],
  orderBy?: string[]
): ExpertiseItem[] {
  if (!orderBy || orderBy.length === 0) return expertise;

  const terms = orderBy.map((t) => t.toLowerCase());

  const scored = expertise.map((item, originalIndex) => {
    const productLower = item.product.toLowerCase();
    const productScore = terms.reduce(
      (sum, term) => sum + (productLower.includes(term) ? 1 : 0),
      0
    );
    const skillScore = item.skills.reduce((sum, sk) => {
      const label = SKILL_LABELS_LOWER[sk];
      return sum + terms.reduce((s, t) => s + (label.includes(t) ? 1 : 0), 0);
    }, 0);
    const score = productScore + skillScore;
    return { item, score, originalIndex };
  });

  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return a.originalIndex - b.originalIndex;
  });

  return scored.map((s) => s.item);
}

// ── Tagline ──────────────────────────────────────────────────────

export function buildTagline(expertise: ExpertiseItem[]): string {
  if (expertise.length === 0) return '';
  return expertise
    .slice(0, 3)
    .map((e) => e.product)
    .join(' \u00B7 ');
}

// ── Tagline highlighting ─────────────────────────────────────────

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function highlightTagline(tagline: string, orderBy?: string[]): ReactNode {
  if (!orderBy || orderBy.length === 0 || !tagline) return tagline;

  const pattern = orderBy.map(escapeRegExp).join('|');
  const regex = new RegExp(`(${pattern})`, 'gi');
  const parts = tagline.split(regex);

  if (parts.length === 1) return tagline;

  // Split with a capturing group produces alternating non-match/match parts; keys count the
  // matches seen so far, so each highlighted span keeps a stable key without the array index.
  let matchCount = 0;
  return parts.map((part, i) => {
    if (i % 2 === 1) {
      matchCount += 1;
      return createElement(
        'span',
        { key: `match-${matchCount}`, className: 'text-primary font-semibold' },
        part
      );
    }
    return part;
  });
}

// ── Render-time availability ─────────────────────────────────────

export type AvailabilityTone = 'live' | 'soon' | 'later';
export interface AvailabilityState {
  text: string;
  tone: AvailabilityTone;
}

const MIN = 60_000; // ms in a minute
const LIVE_WINDOW_MIN = 15; // <= 15 min out (incl. past) → "Available now"
const SOON_WINDOW_MIN = 6 * 60; // < 6h out, same day → "Free in ~Xh"

function isSameLocalDay(a: Date, b: Date): boolean {
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  );
}

function isNextLocalDay(now: Date, next: Date): boolean {
  const tomorrow = new Date(now);
  tomorrow.setDate(now.getDate() + 1);
  return isSameLocalDay(tomorrow, next);
}

function formatTime(d: Date): string {
  return new Intl.DateTimeFormat(undefined, {
    hour: 'numeric',
    minute: d.getMinutes() ? '2-digit' : undefined,
    hour12: true,
  }).format(d); // "9 AM", "2 PM", "9:30 AM"
}

function formatWeekday(d: Date): string {
  return new Intl.DateTimeFormat(undefined, { weekday: 'short' }).format(d); // "Tue"
}

/**
 * Render-time availability state from a single ISO timestamp, or null when there is no time to
 * show (no timestamp, or one that doesn't parse). Computed, never stored. `now` is injectable
 * for deterministic tests.
 */
export function computeAvailability(
  nextAvailableAt: string | null,
  now: Date = new Date()
): AvailabilityState | null {
  if (!nextAvailableAt) return null;
  const next = new Date(nextAvailableAt);
  if (Number.isNaN(next.getTime())) return null;

  const diffMin = (next.getTime() - now.getTime()) / MIN;

  // past or imminent
  if (diffMin <= LIVE_WINDOW_MIN) return { text: 'Available now', tone: 'live' };

  if (isSameLocalDay(now, next)) {
    if (diffMin < SOON_WINDOW_MIN) {
      const hours = Math.max(1, Math.round(diffMin / 60));
      return { text: `Free in ~${hours}h`, tone: 'soon' };
    }
    return { text: 'Available today', tone: 'soon' };
  }

  if (isNextLocalDay(now, next)) {
    return { text: `Next: tomorrow ${formatTime(next)}`, tone: 'later' };
  }
  return { text: `Next: ${formatWeekday(next)} ${formatTime(next)}`, tone: 'later' };
}

/**
 * Availability a card shows, or null for no pill. The pill shows only when there is a real time
 * to show:
 * - Not bookable: no pill, not even a cached slot. The Message button says how to reach them.
 * - Bookable with no slot: no pill. `nextAvailableAt` comes from the availability cache, resolved
 *   over the 14-day advertise window while bookings reach 365 days out, so null means "nothing in
 *   the next 14 days", not "no availability". It is also null before the expert's cache row is
 *   built (search LEFT JOINs `availability_cache`). Book a call still opens the calendar, which
 *   handles an empty window with "Look further ahead" and a Message-instead link.
 */
export function cardAvailability(
  bookable: boolean,
  nextAvailableAt: string | null,
  now?: Date
): AvailabilityState | null {
  if (!bookable) return null;
  return computeAvailability(nextAvailableAt, now);
}

// ── Country display ──────────────────────────────────────────────

export function getCountryDisplay(code: string | null): { name: string; flag: string } | null {
  if (!code) return null;
  const c = getCountryByCode(code.toUpperCase());
  return c ? { name: c.name, flag: c.flag } : null;
}

// ── Distinctions ─────────────────────────────────────────────────

const DISTINCTIONS = [
  {
    key: 'isSalesforceMvp',
    label: 'Salesforce MVP',
    cls: 'text-warning bg-warning/10 border-warning/30',
  },
  {
    key: 'isSalesforceCta',
    label: 'CTA',
    cls: 'text-violet-600 dark:text-violet-400 bg-violet-500/10 border-violet-500/30',
  },
] as const;

export function getDistinctionList(
  d: ExpertCardDistinctions
): ReadonlyArray<{ label: string; cls: string }> {
  return DISTINCTIONS.filter((x) => d[x.key]).map(({ label, cls }) => ({ label, cls }));
}

// ── Profile deep links ───────────────────────────────────────────

/**
 * Fragment of the profile's expertise section — the `id="section-expertise"` anchor in
 * `app/(marketing)/experts/[username]/_components/expert-profile-client.tsx:286`.
 */
export const PROFILE_EXPERTISE_HASH = '#section-expertise';
