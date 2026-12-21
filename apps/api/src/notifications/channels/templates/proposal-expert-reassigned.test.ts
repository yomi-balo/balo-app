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

  it('puts the cancelled-call line before the revoked-link line', () => {
    const body = clientBody({
      cancelledCallStartsIso: ['2030-03-05T09:00:00.000Z'],
      shareLinksRevoked: true,
    });
    expect(body.indexOf('was cancelled')).toBeLessThan(body.indexOf('stopped working'));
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
  it('tells the new expert a proposal is waiting and for whom', async () => {
    const { component, subject } = getEmailTemplate('proposal-expert-reassigned-expert', data);
    expect(subject).toBe('CloudPeak has handed you a proposal for Sales Cloud rollout');
    const html = await render(component);
    expect(html).toContain(
      'The proposal for Northwind Industrial is ready for you on the request page.'
    );
    expect(html).toContain(`/projects/${REQUEST_ID}`);
  });

  it('gives the in-app notice a link to the request', () => {
    expect(getInAppTemplate('proposal-expert-reassigned-expert', data)).toEqual({
      title: 'CloudPeak has handed you a proposal for Sales Cloud rollout',
      body: 'The proposal for Northwind Industrial is ready for you on the request page.',
      actionUrl: `/projects/${REQUEST_ID}`,
    });
  });

  it('never mentions the former expert, a cancelled call or a link to the new expert', async () => {
    const extra = {
      ...data,
      cancelledCallStartsIso: ['2030-03-05T09:00:00.000Z'],
      shareLinksRevoked: true,
    };
    const { component } = getEmailTemplate('proposal-expert-reassigned-expert', extra);
    const html = await render(component);
    expect(html).not.toContain('Sam Okafor');
    expect(html).not.toContain('cancelled');
    expect(html).not.toContain('stopped working');
    expect(getInAppTemplate('proposal-expert-reassigned-expert', extra).body).not.toContain(
      'cancelled'
    );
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
