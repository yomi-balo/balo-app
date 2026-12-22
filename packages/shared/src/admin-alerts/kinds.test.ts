import { describe, it, expect } from 'vitest';
import { ADMIN_ALERT_KINDS } from './kinds';
import type { AdminAlertDetail } from './detail';

const DETAIL: AdminAlertDetail = {
  title: 'An expert application is waiting for review',
  entityLabel: 'Priya Nair',
  evidence: 'Submitted 6 days ago',
  facts: [],
};

describe('ADMIN_ALERT_KINDS — expert.application_pending target (BAL-549)', () => {
  it('targets the id-keyed application review page', () => {
    expect(
      ADMIN_ALERT_KINDS['expert.application_pending'].target({
        entityId: 'a1b2c3',
        detail: DETAIL,
      })
    ).toEqual({ label: 'the application', href: '/admin/applications/a1b2c3' });
  });

  it('never falls back to the admin catalogue', () => {
    const target = ADMIN_ALERT_KINDS['expert.application_pending'].target({
      entityId: 'a1b2c3',
      detail: DETAIL,
    });
    expect(target.href).not.toBe('/admin/catalogue');
  });
});

describe('ADMIN_ALERT_KINDS — change-order kinds (BAL-622)', () => {
  it.each(['project.change_order_stale', 'project.change_order_credit_required'] as const)(
    '%s targets the project page',
    (kind) => {
      expect(ADMIN_ALERT_KINDS[kind].target({ entityId: 'eng_1', detail: DETAIL })).toEqual({
        label: 'the project',
        href: '/engagements/eng_1',
      });
    }
  );

  it('the stale kind is a 15m marketplace finder kind', () => {
    const meta = ADMIN_ALERT_KINDS['project.change_order_stale'];
    expect(meta).toMatchObject({
      group: 'marketplace',
      finder: 'projectChangeOrderStale',
      cadence: '15m',
    });
  });

  it('the credit kind is an event-driven money kind', () => {
    const meta = ADMIN_ALERT_KINDS['project.change_order_credit_required'];
    expect(meta).toMatchObject({ group: 'money', finder: null, cadence: null });
  });
});

describe('ADMIN_ALERT_KINDS — over-estimate kind (BAL-624)', () => {
  it('is a 15m marketplace finder kind that targets the project page', () => {
    const meta = ADMIN_ALERT_KINDS['project.over_estimate'];
    expect(meta).toMatchObject({
      group: 'marketplace',
      finder: 'projectOverEstimate',
      cadence: '15m',
    });
    expect(meta.target({ entityId: 'eng_1', detail: DETAIL })).toEqual({
      label: 'the project',
      href: '/engagements/eng_1',
    });
  });
});

describe('ADMIN_ALERT_KINDS — case.awaiting_expert_reply (BAL-705)', () => {
  it('targets the case page, keyed on the engagement id', () => {
    expect(
      ADMIN_ALERT_KINDS['case.awaiting_expert_reply'].target({ entityId: 'eng_1', detail: DETAIL })
    ).toEqual({ label: 'the case', href: '/cases/eng_1' });
  });

  it('closes itself and emphasises its age after the reply promise', () => {
    const meta = ADMIN_ALERT_KINDS['case.awaiting_expert_reply'];
    expect(meta.closes).toBe(
      'Closes itself once the expert replies, a call connects or is booked, or the case closes.'
    );
    expect(meta.ageEmphasisAfterMinutes).toBe(120);
  });
});

describe('ADMIN_ALERT_KINDS — BAL-710 injection and request-flag kinds', () => {
  it('ai.injection_signal is a platform event-driven kind targeting the company', () => {
    const meta = ADMIN_ALERT_KINDS['ai.injection_signal'];
    expect(meta.group).toBe('platform');
    expect(meta.finder).toBeNull();
    expect(meta.cadence).toBeNull();
    expect(meta.target({ entityId: 'company-1', detail: DETAIL })).toEqual({
      label: 'the company',
      href: '/admin/companies/company-1',
    });
  });

  it('project.request_flagged is a marketplace event-driven kind targeting the request', () => {
    const meta = ADMIN_ALERT_KINDS['project.request_flagged'];
    expect(meta.group).toBe('marketplace');
    expect(meta.finder).toBeNull();
    expect(meta.cadence).toBeNull();
    expect(meta.target({ entityId: 'request-1', detail: DETAIL })).toEqual({
      label: 'the request',
      href: '/projects/request-1',
    });
  });
});

describe('ADMIN_ALERT_KINDS — BAL-714 topup.no_tax_rule', () => {
  it('is a money event-driven kind targeting the company', () => {
    const meta = ADMIN_ALERT_KINDS['topup.no_tax_rule'];
    expect(meta.group).toBe('money');
    expect(meta.finder).toBeNull();
    expect(meta.cadence).toBeNull();
    expect(meta.closes).toContain('tax rule is fixed');
    expect(meta.target({ entityId: 'company-1', detail: DETAIL })).toEqual({
      label: 'the company',
      href: '/admin/companies/company-1',
    });
  });
});

describe('ADMIN_ALERT_KINDS — BAL-656 calendar.drift_near_start', () => {
  it('is a meetings event-driven kind targeting the meeting', () => {
    const meta = ADMIN_ALERT_KINDS['calendar.drift_near_start'];
    expect(meta.group).toBe('meetings');
    expect(meta.finder).toBeNull();
    expect(meta.cadence).toBeNull();
    expect(meta.closes).toContain('expert knows the call is still on');
    expect(meta.target({ entityId: 'meeting-1', detail: DETAIL })).toEqual({
      label: 'the meeting',
      href: '/meetings/meeting-1',
    });
  });
});
