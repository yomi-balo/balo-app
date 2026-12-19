import { describe, it, expect } from 'vitest';
import {
  MARKETING_PAGES,
  MARKETING_PAGE_CTA_PLACEMENTS,
  MARKETING_PAGE_EVENTS,
} from './marketing-pages';
import { MARKETING_EVENTS } from './marketing';
import { MARKETING_HOME_EVENTS } from './marketing-home';

/**
 * BAL-716 — the exact-key-set guard for the marketing content pages' event family (template:
 * `marketing-home.test.ts`). Run with `pnpm vitest run --project packages/analytics` from the repo root.
 */
describe('MARKETING_PAGE_EVENTS', () => {
  it('has exactly the expected keys, in order', () => {
    expect(Object.keys(MARKETING_PAGE_EVENTS)).toEqual([
      'CTA_CLICKED',
      'MODE_SWITCHED',
      'FAQ_TOGGLED',
      'CONTACT_TOPIC_SELECTED',
      'CONTACT_SUBMITTED',
    ]);
  });

  it('maps each constant to its exact snake_case value', () => {
    expect(MARKETING_PAGE_EVENTS.CTA_CLICKED).toBe('marketing_page_cta_clicked');
    expect(MARKETING_PAGE_EVENTS.MODE_SWITCHED).toBe('marketing_page_mode_switched');
    expect(MARKETING_PAGE_EVENTS.FAQ_TOGGLED).toBe('marketing_page_faq_toggled');
    expect(MARKETING_PAGE_EVENTS.CONTACT_TOPIC_SELECTED).toBe(
      'marketing_page_contact_topic_selected'
    );
    expect(MARKETING_PAGE_EVENTS.CONTACT_SUBMITTED).toBe('marketing_page_contact_submitted');
  });

  it('values all carry the marketing_page_ prefix and the naming convention', () => {
    for (const value of Object.values(MARKETING_PAGE_EVENTS)) {
      expect(value).toMatch(/^marketing_page_[a-z]+(_[a-z]+)*$/);
    }
  });

  it('shares no value with the chrome or home families it is split from', () => {
    const values: string[] = Object.values(MARKETING_PAGE_EVENTS);
    for (const other of [
      ...Object.values(MARKETING_EVENTS),
      ...Object.values(MARKETING_HOME_EVENTS),
    ]) {
      expect(values).not.toContain(other);
    }
  });
});

describe('MARKETING_PAGES', () => {
  it('is the exact pinned tuple, in order, with no duplicates', () => {
    expect(MARKETING_PAGES).toEqual(['how-it-works', 'for-experts', 'pricing', 'contact']);
    expect(new Set(MARKETING_PAGES).size).toBe(MARKETING_PAGES.length);
  });
});

describe('MARKETING_PAGE_CTA_PLACEMENTS', () => {
  it('is the exact pinned tuple, in order, with no duplicates', () => {
    expect(MARKETING_PAGE_CTA_PLACEMENTS).toEqual([
      'hero',
      'bigger-job',
      'steps',
      'agency',
      'final',
      'skip-form',
    ]);
    expect(new Set(MARKETING_PAGE_CTA_PLACEMENTS).size).toBe(MARKETING_PAGE_CTA_PLACEMENTS.length);
  });

  /** The header already emits NAV_CLICKED for that click; a nav placement would double-count it. */
  it("does NOT contain 'nav' — the chrome already emits NAV_CLICKED for that click", () => {
    expect(MARKETING_PAGE_CTA_PLACEMENTS).not.toContain('nav');
  });

  it("does NOT contain 'faq' — FAQ links are plain, untracked links", () => {
    expect(MARKETING_PAGE_CTA_PLACEMENTS).not.toContain('faq');
  });
});
