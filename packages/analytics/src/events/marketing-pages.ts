import type { ContactTopic } from '@balo/shared/contact';

/**
 * BAL-716 — the marketing CONTENT PAGES' CLIENT event family (`/how-it-works`, `/for-experts`,
 * `/pricing`, `/contact`).
 *
 * ⚠ Deliberately SEPARATE from `MARKETING_HOME_EVENTS` (`./marketing-home.ts`) for the reason
 * that file gives for splitting from `MARKETING_EVENTS`: its placement and section tuples are
 * pinned and typed against the home page's own sections, and every home payload carries
 * `home_version`. Folding these pages into it would retroactively change what a historical
 * `marketing_home_cta_clicked{placement}` means. The home keeps its family unchanged.
 *
 * Values all carry the `marketing_page_` prefix, so the family's guard regex is
 * `/^marketing_page_[a-z]+(_[a-z]+)*$/`.
 */

/** Which marketing page emitted an event. */
export const MARKETING_PAGES = ['how-it-works', 'for-experts', 'pricing', 'contact'] as const;
export type MarketingPage = (typeof MARKETING_PAGES)[number];

/**
 * Where on a page a CTA was activated. There is deliberately NO `'nav'` placement: the header
 * already dispatches `MARKETING_EVENTS.NAV_CLICKED` for that click, so a nav placement here would
 * emit a second event for one click. Links inside FAQ answers and the FAQ heading are plain,
 * untracked links.
 */
export const MARKETING_PAGE_CTA_PLACEMENTS = [
  'hero',
  'bigger-job',
  'steps',
  'agency',
  'final',
  'skip-form',
] as const;
export type MarketingPageCtaPlacement = (typeof MARKETING_PAGE_CTA_PLACEMENTS)[number];

/** Which "ways to work" tab the How it works page switched to. Type-only: nothing iterates it. */
export type MarketingPageMode = 'projects' | 'quick';

/** What a contact-form submit resolved to. Type-only: nothing iterates it. */
export type MarketingPageContactOutcome = 'sent' | 'rate_limited' | 'error';

export const MARKETING_PAGE_EVENTS = {
  /** A tracked page CTA was activated. `label` is the visible text, without any arrow. */
  CTA_CLICKED: 'marketing_page_cta_clicked',
  /** The How it works mode tab changed (only on a real change). */
  MODE_SWITCHED: 'marketing_page_mode_switched',
  /** A FAQ question was clicked, opening or closing its answer. */
  FAQ_TOGGLED: 'marketing_page_faq_toggled',
  /** The contact form's topic changed (only on a real change). */
  CONTACT_TOPIC_SELECTED: 'marketing_page_contact_topic_selected',
  /** A contact-form submit resolved on the server. */
  CONTACT_SUBMITTED: 'marketing_page_contact_submitted',
} as const;

export interface MarketingPageEventMap {
  [MARKETING_PAGE_EVENTS.CTA_CLICKED]: {
    page: MarketingPage;
    placement: MarketingPageCtaPlacement;
    label: string;
  };
  [MARKETING_PAGE_EVENTS.MODE_SWITCHED]: {
    page: MarketingPage;
    mode: MarketingPageMode;
  };
  /** `question_index` is 0-based; `expanded` is the state after the click. */
  [MARKETING_PAGE_EVENTS.FAQ_TOGGLED]: {
    page: MarketingPage;
    question_index: number;
    expanded: boolean;
  };
  [MARKETING_PAGE_EVENTS.CONTACT_TOPIC_SELECTED]: {
    topic: ContactTopic;
  };
  [MARKETING_PAGE_EVENTS.CONTACT_SUBMITTED]: {
    topic: ContactTopic;
    outcome: MarketingPageContactOutcome;
  };
}
