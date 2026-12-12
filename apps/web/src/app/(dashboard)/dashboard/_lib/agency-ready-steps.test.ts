import { describe, it, expect } from 'vitest';
import {
  AGENCY_PAYOUTS_HREF,
  AGENCY_TEAM_HREF,
  buildAgencyReadySteps,
  type AgencyReadyStep,
} from './agency-ready-steps';
import type { AgencyDashboardView } from './load-agency-dashboard';

type Facts = Parameters<typeof buildAgencyReadySteps>[0];

/** The design's four stages of a non-consulting owner's first weeks (`STAGES`). */
const BASE: Facts = {
  agencyName: 'Cloudline Partners',
  domain: 'cloudline.example',
  memberCount: 1,
  waitingInviteCount: 0,
  approvedCount: 0,
  inReviewCount: 0,
  firstApprovedName: null,
  hasPayoutDetails: false,
  managesBilling: true,
};

const FRESH: Facts = BASE;
const REVIEW: Facts = { ...BASE, memberCount: 3, waitingInviteCount: 0, inReviewCount: 2 };
const NEEDS_DETAILS: Facts = {
  ...BASE,
  memberCount: 4,
  approvedCount: 1,
  inReviewCount: 2,
  firstApprovedName: 'Sam Ortiz',
};
const READY: Facts = { ...NEEDS_DETAILS, memberCount: 5, approvedCount: 2, hasPayoutDetails: true };

function states(steps: AgencyReadyStep[]): string[] {
  return steps.map((step) => step.state);
}

describe('buildAgencyReadySteps (BAL-699)', () => {
  it('fresh: invite is to do, review waits, payouts are locked', () => {
    const steps = buildAgencyReadySteps(FRESH);
    expect(steps.map((s) => s.key)).toEqual(['invite', 'review', 'payouts']);
    expect(states(steps)).toEqual(['todo', 'waiting', 'locked']);
    expect(steps[0]).toMatchObject({
      title: 'Invite your consultants',
      body: 'They each apply as an expert, and Balo reviews every application.',
      action: { label: 'Invite', href: AGENCY_TEAM_HREF },
    });
    expect(steps[1]).toMatchObject({
      title: 'Balo reviews their applications',
      body: 'Nothing to review yet. This starts when someone applies.',
      action: null,
    });
    expect(steps[2]).toMatchObject({
      body: 'You can add them once one of your experts is approved.',
      action: null,
    });
  });

  it('review: invited consultants are in review — waiting, never a countdown', () => {
    const steps = buildAgencyReadySteps(REVIEW);
    expect(states(steps)).toEqual(['done', 'waiting', 'locked']);
    expect(steps[0]?.body).toBe(
      "2 invited. Anyone with an @cloudline.example email can also join, by applying or by saying they won't consult."
    );
    expect(steps[1]?.body).toBe(
      '2 applications in review. Reviews usually take 2–3 business days.'
    );
  });

  it('counts a single application in the singular', () => {
    const steps = buildAgencyReadySteps({ ...REVIEW, inReviewCount: 1 });
    expect(steps[1]?.body).toBe('1 application in review. Reviews usually take 2–3 business days.');
  });

  it('needs details: the first approval is attributed to the person @ the agency, and payouts open', () => {
    const steps = buildAgencyReadySteps(NEEDS_DETAILS);
    expect(states(steps)).toEqual(['done', 'done', 'todo']);
    expect(steps[1]).toMatchObject({
      title: 'Your first expert is approved',
      body: 'Sam Ortiz @ Cloudline Partners was approved.',
    });
    expect(steps[2]).toMatchObject({
      body: "Sam Ortiz can't appear in search until Cloudline Partners has payout details.",
      action: { label: 'Add details', href: AGENCY_PAYOUTS_HREF },
    });
  });

  it('ready: every step is done and nothing asks for an action', () => {
    const steps = buildAgencyReadySteps(READY);
    expect(states(steps)).toEqual(['done', 'done', 'done']);
    expect(steps[2]?.action).toBeNull();
  });

  it('offers the payouts action only to someone who can manage billing', () => {
    const steps = buildAgencyReadySteps({ ...NEEDS_DETAILS, managesBilling: false });
    expect(steps[2]).toMatchObject({ state: 'todo', action: null });
  });

  it('counts a waiting invite as invited even before anyone has joined', () => {
    const steps = buildAgencyReadySteps({ ...FRESH, waitingInviteCount: 2 });
    expect(steps[0]).toMatchObject({ state: 'done' });
    expect(steps[0]?.body).toContain('2 invited.');
  });

  it('drops the join-by-domain line when the viewer has no usable domain', () => {
    const steps = buildAgencyReadySteps({ ...REVIEW, domain: null });
    expect(steps[0]?.body).toBe('2 invited.');
  });

  it('falls back to neutral wording when the approved expert has no name on record', () => {
    const steps = buildAgencyReadySteps({ ...NEEDS_DETAILS, firstApprovedName: null });
    expect(steps[1]?.body).toBe('An expert @ Cloudline Partners was approved.');
    expect(steps[2]?.body).toBe(
      "Your first expert can't appear in search until Cloudline Partners has payout details."
    );
  });

  it('accepts a full dashboard view as its input', () => {
    const view: AgencyDashboardView = {
      ...READY,
      firstName: 'Elena',
      manages: true,
      liveProjectCount: 2,
      ownApplication: 'none',
      canOpenProjects: true,
    };
    expect(buildAgencyReadySteps(view)).toHaveLength(3);
  });
});
