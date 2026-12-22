import { describe, it, expect } from 'vitest';
import { render } from '@react-email/render';
import { getEmailTemplate } from './index.js';
import { getInAppTemplate } from './in-app-templates.js';
import {
  proposalReassignedButtonLabel,
  proposalReassignedFields,
  proposalReassignedPath,
} from './proposal-expert-reassigned-copy.js';

const REQUEST_ID = '550e8400-e29b-41d4-a716-446655440001';
const data = {
  projectRequestId: REQUEST_ID,
  title: 'Sales Cloud rollout',
  agencyName: 'CloudPeak',
  clientCompanyName: 'Northwind Industrial',
  expertName: 'Priya Nair',
  formerExpertName: 'Sam Okafor',
  proposalStatus: 'submitted',
  cancelledCallStartsIso: [],
  shareLinksRevoked: false,
  recipientName: 'Dana',
};

const SUBMITTED_BODY =
  'Sam Okafor has moved on from CloudPeak, so Priya Nair now has the proposal and the files you shared with it.';

const clientBody = (extra: Record<string, unknown> = {}): string =>
  getInAppTemplate('proposal-expert-reassigned-client', { ...data, ...extra }).body;

describe('proposal-expert-reassigned-client', () => {
  it('names the agency, the new expert and the proposal in the subject and body', async () => {
    const { component, subject } = getEmailTemplate('proposal-expert-reassigned-client', data);
    expect(subject).toBe('CloudPeak has handed your Sales Cloud rollout proposal to Priya Nair');
    const html = await render(component);
    expect(html).toContain('Dana');
    expect(html).toContain(SUBMITTED_BODY);
    expect(html).toContain(`/projects/${REQUEST_ID}`);
  });

  it('gives the in-app notice the same words and a link to the request', () => {
    expect(getInAppTemplate('proposal-expert-reassigned-client', data)).toEqual({
      title: 'CloudPeak has handed your Sales Cloud rollout proposal to Priya Nair',
      body: SUBMITTED_BODY,
      actionUrl: `/projects/${REQUEST_ID}`,
    });
  });

  it.each([
    [
      'draft',
      'Sam Okafor has moved on from CloudPeak, so your proposal will now come from Priya Nair.',
    ],
    [
      'changes_requested',
      'Sam Okafor has moved on from CloudPeak, and Priya Nair has your requested changes.',
    ],
    ['submitted', SUBMITTED_BODY],
  ])('words the %s status', (proposalStatus, expected) => {
    expect(clientBody({ proposalStatus })).toBe(expected);
  });

  it('falls back to a neutral line for a missing or unknown status', () => {
    const neutral = 'Sam Okafor has moved on from CloudPeak, so Priya Nair now has your proposal.';
    expect(clientBody({ proposalStatus: undefined })).toBe(neutral);
    expect(clientBody({ proposalStatus: 'accepted' })).toBe(neutral);
  });

  it('adds one cancelled-call line naming the date, the former and the new expert', () => {
    expect(clientBody({ cancelledCallStartsIso: ['2030-03-05T09:00:00.000Z'] })).toBe(
      `${SUBMITTED_BODY} Your call on 5 March 2030 with Sam Okafor was cancelled — book a time with Priya Nair whenever suits.`
    );
  });

  it('lists several call dates in time order, once per day, and caps the list', () => {
    expect(
      clientBody({
        cancelledCallStartsIso: [
          '2030-03-07T09:00:00.000Z',
          '2030-03-05T09:00:00.000Z',
          '2030-03-05T15:00:00.000Z',
        ],
      })
    ).toContain('Your calls on 5 March 2030 and 7 March 2030 with Sam Okafor were cancelled');
    expect(
      clientBody({
        cancelledCallStartsIso: [
          '2030-03-01T09:00:00.000Z',
          '2030-03-02T09:00:00.000Z',
          '2030-03-03T09:00:00.000Z',
          '2030-03-04T09:00:00.000Z',
          '2030-03-05T09:00:00.000Z',
        ],
      })
    ).toContain('Your calls on 1 March 2030, 2 March 2030, 3 March 2030 and 2 more with');
  });

  it('drops an unparseable call start and omits the line when none remain', () => {
    expect(clientBody({ cancelledCallStartsIso: ['not a date', 42] })).toBe(SUBMITTED_BODY);
    expect(clientBody({ cancelledCallStartsIso: 'nope' })).toBe(SUBMITTED_BODY);
  });

  it('adds the revoked-link line only when links were revoked', () => {
    const line =
      'Links you shared to this proposal have stopped working; share it again from the proposal page.';
    expect(clientBody({ shareLinksRevoked: true })).toBe(`${SUBMITTED_BODY} ${line}`);
    expect(clientBody({ shareLinksRevoked: false })).not.toContain('stopped working');
    expect(clientBody({ shareLinksRevoked: 'yes' })).not.toContain('stopped working');
  });

  it('words a revoked staff-sent link as the Balo team’s, not the client’s to re-share', () => {
    const body = clientBody({
      revokedStaffLinks: [{ recipientEmail: 'dana@northwind.example', recipientFirstName: 'Dana' }],
    });
    expect(body).toContain(
      'Any link the Balo team emailed about this proposal has stopped working; the Balo team can send a new one.'
    );
    expect(body).not.toContain('share it again from the proposal page');
  });

  it('puts the cancelled-call line before the revoked-link line', () => {
    const body = clientBody({
      cancelledCallStartsIso: ['2030-03-05T09:00:00.000Z'],
      shareLinksRevoked: true,
    });
    expect(body.indexOf('was cancelled')).toBeLessThan(body.indexOf('stopped working'));
  });

  it('formats call dates in the recipient’s timezone, and in UTC without one', async () => {
    const late = { cancelledCallStartsIso: ['2030-03-05T23:30:00.000Z'] };
    expect(clientBody({ ...late, recipientTimezone: 'Australia/Sydney' })).toContain(
      'Your call on 6 March 2030 with'
    );
    expect(clientBody({ ...late, recipientTimezone: null })).toContain(
      'Your call on 5 March 2030 with'
    );
    expect(clientBody({ ...late, recipientTimezone: 'Not/AZone' })).toContain(
      'Your call on 5 March 2030 with'
    );
    const { component } = getEmailTemplate('proposal-expert-reassigned-client', {
      ...data,
      ...late,
      recipientTimezone: 'Australia/Sydney',
    });
    expect(await render(component)).toContain('Your call on 6 March 2030 with');
  });

  it('renders the extra lines in the email too', async () => {
    const { component } = getEmailTemplate('proposal-expert-reassigned-client', {
      ...data,
      cancelledCallStartsIso: ['2030-03-05T09:00:00.000Z'],
      shareLinksRevoked: true,
    });
    const html = await render(component);
    expect(html).toContain('was cancelled');
    expect(html).toContain('stopped working');
  });

  it('strips control characters from the subject', () => {
    const { subject } = getEmailTemplate('proposal-expert-reassigned-client', {
      ...data,
      title: 'Line one\r\nBcc: x@evil.test',
    });
    expect(subject).not.toMatch(/[\r\n]/);
  });

  it('falls back to neutral wording when the snapshot is missing', () => {
    const { subject } = getEmailTemplate('proposal-expert-reassigned-client', {});
    expect(subject).toBe("Your expert's agency has handed your proposal to another expert");
    expect(getEmailTemplate('proposal-expert-reassigned-expert', {}).subject).toBe(
      "Your expert's agency has handed you a proposal"
    );
    expect(getInAppTemplate('proposal-expert-reassigned-client', {}).actionUrl).toBe('/dashboard');
  });

  it('carries no gendered pronoun', async () => {
    const { component } = getEmailTemplate('proposal-expert-reassigned-client', {
      ...data,
      cancelledCallStartsIso: ['2030-03-05T09:00:00.000Z'],
      shareLinksRevoked: true,
    });
    expect(await render(component)).not.toMatch(/\b(he|she|his|her|him)\b/i);
  });
});

describe('proposal-expert-reassigned-expert', () => {
  const expertBody = (extra: Record<string, unknown> = {}): string =>
    getInAppTemplate('proposal-expert-reassigned-expert', { ...data, ...extra }).body;

  it('tells the new expert where the proposal stands and for whom', async () => {
    const { component, subject } = getEmailTemplate('proposal-expert-reassigned-expert', data);
    expect(subject).toBe('CloudPeak has handed you a proposal for Sales Cloud rollout');
    const html = await render(component);
    expect(html).toContain(
      'The proposal for Northwind Industrial has already been sent to them, and it&#x27;s on the request page for you.'
    );
    expect(html).toContain(`/projects/${REQUEST_ID}`);
  });

  it('gives the in-app notice a link to the request', () => {
    expect(getInAppTemplate('proposal-expert-reassigned-expert', data)).toEqual({
      title: 'CloudPeak has handed you a proposal for Sales Cloud rollout',
      body: "The proposal for Northwind Industrial has already been sent to them, and it's on the request page for you.",
      actionUrl: `/projects/${REQUEST_ID}`,
    });
  });

  it.each([
    [
      'draft',
      'The proposal for Northwind Industrial is still a draft, ready for you to finish and send from the request page.',
    ],
    [
      'changes_requested',
      "Northwind Industrial asked for changes to the proposal, and you've inherited them: the changes to make are on the request page.",
    ],
    [undefined, 'The proposal for Northwind Industrial is ready for you on the request page.'],
  ])('words the %s status', (proposalStatus, expected) => {
    expect(expertBody({ proposalStatus })).toBe(expected);
  });

  it('says the client may soon book when calls were cancelled', () => {
    expect(expertBody({ cancelledCallStartsIso: ['2030-03-05T09:00:00.000Z'] })).toContain(
      'Northwind Industrial had a call booked with Sam Okafor that we cancelled, so they may soon book a time with you.'
    );
    expect(
      expertBody({
        cancelledCallStartsIso: ['2030-03-05T09:00:00.000Z', '2030-03-06T09:00:00.000Z'],
      })
    ).toContain('had calls booked with Sam Okafor');
    expect(expertBody()).not.toContain('cancelled');
  });

  it('never mentions a revoked link to the new expert', () => {
    expect(
      expertBody({
        shareLinksRevoked: true,
        revokedStaffLinks: [{ recipientEmail: 'a@b.test', recipientFirstName: null }],
      })
    ).not.toContain('stopped working');
  });
});

describe('proposal-expert-reassigned-owner', () => {
  const owner = {
    ...data,
    revokedStaffLinks: [{ recipientEmail: 'dana@northwind.example', recipientFirstName: 'Dana' }],
  };

  it('tells the Balo owner who the dead link went to and to re-send from the new track', async () => {
    const { component, subject } = getEmailTemplate('proposal-expert-reassigned-owner', owner);
    expect(subject).toBe('The proposal link you sent for Sales Cloud rollout needs sending again');
    const html = await render(component);
    expect(html).toContain('Sam Okafor has moved on from CloudPeak');
    expect(html).toContain('Dana (dana@northwind.example)');
    expect(html).toContain('send the proposal again from Priya Nair');
    expect(html).toContain(`/projects/${REQUEST_ID}`);
  });

  it('gives the in-app notice the same words and a link to the request', () => {
    const notice = getInAppTemplate('proposal-expert-reassigned-owner', owner);
    expect(notice.title).toBe(
      'The proposal link you sent for Sales Cloud rollout needs sending again'
    );
    expect(notice.body).toContain('no longer work');
    expect(notice.actionUrl).toBe(`/projects/${REQUEST_ID}`);
  });

  it('names the plural links', () => {
    const two = getInAppTemplate('proposal-expert-reassigned-owner', {
      ...data,
      revokedStaffLinks: [
        { recipientEmail: 'a@b.test', recipientFirstName: null },
        { recipientEmail: 'c@d.test', recipientFirstName: null },
      ],
    });
    expect(two.body).toContain('links sent to a@b.test, c@d.test no longer work.');
    expect(getInAppTemplate('proposal-expert-reassigned-owner', owner).body).toContain(
      'the link sent to Dana (dana@northwind.example) no longer works.'
    );
  });

  it('falls back to a neutral headline without a title', () => {
    expect(getEmailTemplate('proposal-expert-reassigned-owner', {}).subject).toBe(
      'A proposal has moved to another expert'
    );
    expect(
      getEmailTemplate('proposal-expert-reassigned-owner', {
        revokedStaffLinks: [{ recipientEmail: 'a@b.test' }],
      }).subject
    ).toBe('A proposal link you sent needs sending again');
  });

  describe('when nobody has joined the company', () => {
    const unclaimed = {
      ...data,
      relationshipId: 'rel-new',
      revokedStaffLinks: [],
      awaitingClientClaim: true,
    };

    it('asks the owner to review and send the new expert’s copy, by email and in-app', async () => {
      const notice = getInAppTemplate('proposal-expert-reassigned-owner', unclaimed);
      expect(notice).toEqual({
        title: "Review and send Priya Nair's copy for Sales Cloud rollout",
        body: "Sam Okafor has moved on from CloudPeak, so the proposal now sits with Priya Nair. Nobody at Northwind Industrial has joined Balo yet. Review and send Priya Nair's copy.",
        actionUrl: `/projects/${REQUEST_ID}/proposal/rel-new`,
      });
      const { component, subject } = getEmailTemplate(
        'proposal-expert-reassigned-owner',
        unclaimed
      );
      expect(subject).toBe(notice.title);
      const html = await render(component);
      expect(html).toContain('Review and send Priya Nair&#x27;s copy.');
      expect(html).toContain(`/projects/${REQUEST_ID}/proposal/rel-new`);
      expect(html).not.toMatch(/\b(he|she|his|her|him)\b/i);
    });

    it('keeps the review line when a staff-sent link was revoked too', () => {
      const { title, body } = getInAppTemplate('proposal-expert-reassigned-owner', {
        ...unclaimed,
        revokedStaffLinks: owner.revokedStaffLinks,
      });
      expect(title).toBe('The proposal link you sent for Sales Cloud rollout needs sending again');
      expect(body).toContain('no longer works.');
      expect(body).toContain("Review and send Priya Nair's copy.");
    });

    it('does not ask for a send while the proposal is still with the expert', () => {
      const notice = getInAppTemplate('proposal-expert-reassigned-owner', {
        ...unclaimed,
        proposalStatus: 'draft',
      });
      expect(notice.title).toBe('The Sales Cloud rollout proposal has moved to Priya Nair');
      expect(notice.body).toContain(
        "Priya Nair has it to finish, and you'll be asked to review it once it's submitted."
      );
      expect(notice.body).not.toContain('Review and send');
      expect(notice.actionUrl).toBe(`/projects/${REQUEST_ID}`);
    });

    it('never tells the new expert the proposal was already sent', async () => {
      const { body } = getInAppTemplate('proposal-expert-reassigned-expert', unclaimed);
      expect(body).toBe(
        "The proposal for Northwind Industrial is submitted, and the Balo team will review it and send it on. It's on the request page for you."
      );
      const { component } = getEmailTemplate('proposal-expert-reassigned-expert', unclaimed);
      expect(await render(component)).not.toContain('already been sent');
    });
  });
});

describe('proposal reassigned copy helpers', () => {
  it('trims snapshot text and treats blanks as missing', () => {
    expect(
      proposalReassignedFields({ agencyName: '  CloudPeak ', expertName: '   ' })
    ).toMatchObject({ agencyName: 'CloudPeak', expertName: 'another expert' });
  });

  it('labels the button with the title, or neutrally without one', () => {
    expect(proposalReassignedButtonLabel(proposalReassignedFields(data))).toBe(
      'Open Sales Cloud rollout'
    );
    expect(proposalReassignedButtonLabel(proposalReassignedFields({}))).toBe('Open the request');
  });

  it('links to the request page, and to the dashboard without an id', () => {
    expect(proposalReassignedPath({ projectRequestId: 'r1' })).toBe('/projects/r1');
    expect(proposalReassignedPath({})).toBe('/dashboard');
    expect(proposalReassignedPath({ projectRequestId: '' })).toBe('/dashboard');
  });
});
