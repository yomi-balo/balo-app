import { describe, it, expect } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  NAV_BADGE_NEEDS_ATTENTION,
  NAV_BADGE_RENDERERS,
  hasMoreAttention,
  moreButtonLabel,
  type NavBadgeCounts,
} from './nav-badges';
import type { EnabledNavEntry } from './nav-registry';

const COUNTS: NavBadgeCounts = {
  checklistCompletedCount: 0,
  checklistAllComplete: false,
  agencyPayoutDetailsNeeded: false,
};

describe('NAV_BADGE_NEEDS_ATTENTION.expertChecklist (BAL-501)', () => {
  it('needs attention when the checklist is incomplete', () => {
    expect(
      NAV_BADGE_NEEDS_ATTENTION.expertChecklist({
        ...COUNTS,
        checklistCompletedCount: 3,
        checklistAllComplete: false,
      })
    ).toBe(true);
  });

  it('does NOT need attention once the checklist is all-complete', () => {
    expect(
      NAV_BADGE_NEEDS_ATTENTION.expertChecklist({
        ...COUNTS,
        checklistCompletedCount: 5,
        checklistAllComplete: true,
      })
    ).toBe(false);
  });
});

function badgedEntry(): EnabledNavEntry {
  return {
    key: 'expert_settings',
    label: 'Expert Settings',
    icon: (() => null) as unknown as EnabledNavEntry['icon'],
    section: 'secondary',
    workspaceTypes: ['expert'],
    requires: () => true,
    mobilePriority: 'more',
    badgeSource: 'expertChecklist',
    enabled: true,
    href: '/expert/settings',
  };
}

function unbadgedEntry(): EnabledNavEntry {
  return {
    key: 'account',
    label: 'Account',
    icon: (() => null) as unknown as EnabledNavEntry['icon'],
    section: 'secondary',
    workspaceTypes: ['company', 'expert'],
    requires: () => true,
    mobilePriority: 'more',
    enabled: true,
    href: '/settings/account',
  };
}

describe('hasMoreAttention (BAL-501)', () => {
  it('false when no item carries a badge', () => {
    expect(hasMoreAttention([unbadgedEntry()], COUNTS)).toBe(false);
  });

  it('false when the badged item is complete', () => {
    expect(
      hasMoreAttention([badgedEntry()], {
        ...COUNTS,
        checklistCompletedCount: 5,
        checklistAllComplete: true,
      })
    ).toBe(false);
  });

  it('true when the badged item is incomplete', () => {
    expect(
      hasMoreAttention([badgedEntry()], {
        ...COUNTS,
        checklistCompletedCount: 3,
        checklistAllComplete: false,
      })
    ).toBe(true);
  });
});

function agencyBadgedEntry(): EnabledNavEntry {
  return { ...badgedEntry(), key: 'agency_settings', badgeSource: 'agencyPayoutDetails' };
}

describe('the agency payout-details badge (BAL-699)', () => {
  it('renders an amber dot named "Payout details needed" when the details are still to add', () => {
    const html = renderToStaticMarkup(
      NAV_BADGE_RENDERERS.agencyPayoutDetails({ ...COUNTS, agencyPayoutDetailsNeeded: true })
    );
    expect(html).toContain('aria-label="Payout details needed"');
    expect(html).toContain('bg-warning');
  });

  it('renders nothing once the details exist', () => {
    expect(renderToStaticMarkup(NAV_BADGE_RENDERERS.agencyPayoutDetails(COUNTS))).toBe('');
  });

  it('needs attention exactly when the details are needed, and lights the More dot', () => {
    expect(NAV_BADGE_NEEDS_ATTENTION.agencyPayoutDetails(COUNTS)).toBe(false);
    expect(
      NAV_BADGE_NEEDS_ATTENTION.agencyPayoutDetails({ ...COUNTS, agencyPayoutDetailsNeeded: true })
    ).toBe(true);
    expect(
      hasMoreAttention([agencyBadgedEntry()], { ...COUNTS, agencyPayoutDetailsNeeded: true })
    ).toBe(true);
    expect(hasMoreAttention([agencyBadgedEntry()], COUNTS)).toBe(false);
  });
});

describe('moreButtonLabel (BAL-501)', () => {
  it('0 → plain "More"', () => {
    expect(moreButtonLabel(0)).toBe('More');
  });

  it('1 → singular grammar', () => {
    expect(moreButtonLabel(1)).toBe('More, 1 item needs attention');
  });

  it('2 → plural grammar', () => {
    expect(moreButtonLabel(2)).toBe('More, 2 items need attention');
  });
});
