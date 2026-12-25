import { describe, it, expect } from 'vitest';
import {
  PROPOSAL_CHANGE_SECTIONS,
  proposalChangeSectionPhrase,
} from '@balo/shared/project-requests';
import { getInAppTemplate } from './in-app-templates.js';

describe('getInAppTemplate', () => {
  describe('proposal accepted by a colleague (BAL-696)', () => {
    const data = {
      acceptorName: 'Dana Okafor',
      companyName: 'Northwind Industrial',
      proposalTitle: 'CPQ rollout',
      projectRequestId: 'req-1',
      relationshipId: 'rel-1',
    };

    it('tells the contact who accepted and lands on the project', () => {
      expect(getInAppTemplate('proposal-accepted-by-colleague', data)).toEqual({
        title: 'Dana Okafor accepted the proposal',
        body: 'CPQ rollout',
        actionUrl: '/projects/req-1?thread=rel-1',
      });
    });

    it('tells the Balo owner who accepted and where they sit, landing on the staff proposal page', () => {
      expect(getInAppTemplate('proposal-accepted-by-colleague-balo-owner', data)).toEqual({
        title: 'Dana Okafor @ Northwind Industrial accepted the proposal',
        body: 'CPQ rollout',
        actionUrl: '/projects/req-1/proposal/rel-1',
      });
    });

    it('falls back to neutral wording and no link when the payload is bare', () => {
      expect(getInAppTemplate('proposal-accepted-by-colleague', {})).toEqual({
        title: 'A colleague accepted the proposal',
        body: 'a proposal',
        actionUrl: undefined,
      });
      expect(getInAppTemplate('proposal-accepted-by-colleague-balo-owner', {})).toEqual({
        title: 'A colleague @ the client accepted the proposal',
        body: 'a proposal',
        actionUrl: undefined,
      });
    });
  });

  describe('request-email-reply-received (BAL-697)', () => {
    const data = { requestTitle: 'CPQ rollout', projectRequestId: 'req-1' };

    it('says a client replied by email and deep-links to the request', () => {
      expect(getInAppTemplate('request-email-reply-received', { ...data, held: false })).toEqual({
        title: 'A client replied by email',
        body: 'CPQ rollout',
        actionUrl: '/projects/req-1',
      });
    });

    it('says the reply came from an outside address when it is held', () => {
      expect(getInAppTemplate('request-email-reply-received', { ...data, held: true }).title).toBe(
        'An email reply came from an outside address'
      );
    });

    it('never carries reply content, and degrades without a title or request id', () => {
      const bare = getInAppTemplate('request-email-reply-received', {});
      expect(bare).toEqual({
        title: 'A client replied by email',
        body: 'a project request',
        actionUrl: undefined,
      });
    });
  });

  describe('proposal contact alerts (BAL-694)', () => {
    const ids = {
      contactFirstName: 'Casey',
      proposalTitle: 'CPQ rollout',
      projectRequestId: 'req-1',
      relationshipId: 'rel-1',
    };

    it('proposal-contact-opened names the contact, says on Balo and deep-links to the proposal', () => {
      expect(getInAppTemplate('proposal-contact-opened', ids)).toEqual({
        title: 'Casey opened the proposal on Balo',
        body: 'CPQ rollout',
        actionUrl: '/projects/req-1/proposal/rel-1',
      });
    });

    it('proposal-contact-unopened-reminder says not opened on Balo, with the PDF hint only when attached', () => {
      const attached = getInAppTemplate('proposal-contact-unopened-reminder', {
        ...ids,
        pdfAttached: true,
      });
      expect(attached).toEqual({
        title: 'Proposal not opened on Balo yet',
        body: "Casey hasn't opened the proposal on Balo yet. They may have read the attached PDF.",
        actionUrl: '/projects/req-1/proposal/rel-1',
      });
      const bare = getInAppTemplate('proposal-contact-unopened-reminder', {
        ...ids,
        pdfAttached: false,
      });
      expect(bare.body).toBe("Casey hasn't opened the proposal on Balo yet.");
    });

    it.each(['', '   ', undefined])(
      'falls back to "The contact" when the first name is %j',
      (contactFirstName) => {
        expect(
          getInAppTemplate('proposal-contact-opened', { ...ids, contactFirstName }).title
        ).toBe('The contact opened the proposal on Balo');
        expect(
          getInAppTemplate('proposal-contact-unopened-reminder', { ...ids, contactFirstName }).body
        ).toBe("The contact hasn't opened the proposal on Balo yet.");
      }
    );

    it('trims the first name', () => {
      expect(
        getInAppTemplate('proposal-contact-opened', { ...ids, contactFirstName: '  Casey ' }).title
      ).toBe('Casey opened the proposal on Balo');
    });

    it.each(['proposal-contact-opened', 'proposal-contact-unopened-reminder'])(
      '%s falls back gracefully and never claims the email was opened',
      (template) => {
        const result = getInAppTemplate(template, {});
        expect(result.actionUrl).toBeUndefined();
        expect(`${result.title} ${result.body}`).not.toMatch(/opened (the|your) email/i);
        expect(`${result.title} ${result.body}`).toContain('on Balo');
      }
    );

    it('has no link when only one of the two ids is present', () => {
      expect(
        getInAppTemplate('proposal-contact-opened', { projectRequestId: 'req-1' }).actionUrl
      ).toBeUndefined();
    });
  });

  describe('project-changes-requested', () => {
    it.each(PROPOSAL_CHANGE_SECTIONS)('names the %s section by its phrase', (section) => {
      const result = getInAppTemplate('project-changes-requested', {
        clientName: 'Dana',
        section,
        projectTitle: 'CPQ implementation',
        projectRequestId: 'req-1',
      });
      expect(result).toEqual({
        title: 'Changes requested',
        body: `Dana asked for a change to ${proposalChangeSectionPhrase(section)} in your proposal for "CPQ implementation"`,
        actionUrl: '/projects/req-1',
      });
      expect(result.body).not.toContain('payment_terms');
    });

    it('says Balo reviews the revision first when staff raised it (BAL-720)', () => {
      const result = getInAppTemplate('project-changes-requested', {
        clientName: 'Luke @ Balo',
        section: 'pricing',
        projectTitle: 'CPQ implementation',
        projectRequestId: 'req-1',
        requestedBy: 'balo',
      });
      expect(result.body).toBe(
        `Luke @ Balo asked for a change to ${proposalChangeSectionPhrase('pricing')} in your proposal for "CPQ implementation" before Balo sends it to the client`
      );
    });

    it('keeps the client copy byte-identical for requestedBy:client', () => {
      const base = {
        clientName: 'Dana',
        section: 'pricing',
        projectTitle: 'CPQ implementation',
        projectRequestId: 'req-1',
      };
      expect(
        getInAppTemplate('project-changes-requested', { ...base, requestedBy: 'client' })
      ).toEqual(getInAppTemplate('project-changes-requested', base));
    });

    it('reads as the whole proposal when the section is missing', () => {
      const result = getInAppTemplate('project-changes-requested', {});
      expect(result.body).toBe(
        'The client asked for a change to the proposal in your proposal for "a project"'
      );
      expect(result.actionUrl).toBeUndefined();
    });
  });

  describe('booking-confirmed-client', () => {
    it('names the expert party and deep-links to the case, new case', () => {
      const result = getInAppTemplate('booking-confirmed-client', {
        expertPartyLabel: 'CloudPeak',
        engagementId: 'engagement-123',
        isNewCase: true,
      });
      expect(result).toEqual({
        title: 'Consultation confirmed',
        body: 'Your consultation with CloudPeak is confirmed.',
        actionUrl: '/cases/engagement-123',
      });
    });

    it('uses the attach copy when isNewCase is false', () => {
      const result = getInAppTemplate('booking-confirmed-client', {
        expertPartyLabel: 'CloudPeak',
        engagementId: 'engagement-123',
        isNewCase: false,
      });
      expect(result.body).toBe('Another consultation with CloudPeak is confirmed.');
    });

    it('falls back to "Your expert" when expertPartyLabel is missing', () => {
      const result = getInAppTemplate('booking-confirmed-client', { isNewCase: true });
      expect(result.body).toBe('Your consultation with Your expert is confirmed.');
    });

    it('omits actionUrl when engagementId is missing', () => {
      const result = getInAppTemplate('booking-confirmed-client', { isNewCase: true });
      expect(result.actionUrl).toBeUndefined();
    });
  });

  describe('booking-confirmed-expert', () => {
    it('names the client company and deep-links to the case, new case', () => {
      const result = getInAppTemplate('booking-confirmed-expert', {
        clientCompanyName: 'Northwind Industrial',
        engagementId: 'engagement-456',
        isNewCase: true,
      });
      expect(result).toEqual({
        title: 'New booking',
        body: 'Northwind Industrial booked a consultation with you.',
        actionUrl: '/cases/engagement-456',
      });
    });

    it('uses the attach copy when isNewCase is false', () => {
      const result = getInAppTemplate('booking-confirmed-expert', {
        clientCompanyName: 'Northwind Industrial',
        engagementId: 'engagement-456',
        isNewCase: false,
      });
      expect(result.body).toBe('Northwind Industrial booked another consultation with you.');
    });

    it('falls back to "A client" when clientCompanyName is missing', () => {
      const result = getInAppTemplate('booking-confirmed-expert', { isNewCase: true });
      expect(result.body).toBe('A client booked a consultation with you.');
    });

    it('omits actionUrl when engagementId is missing', () => {
      const result = getInAppTemplate('booking-confirmed-expert', { isNewCase: true });
      expect(result.actionUrl).toBeUndefined();
    });
  });

  describe('new-message', () => {
    it('returns correct title, body, and actionUrl', () => {
      const result = getInAppTemplate('new-message', { caseId: 'case-456' });
      expect(result).toEqual({
        title: 'New message',
        body: 'You have a new message in your consultation',
        actionUrl: '/cases/case-456',
      });
    });

    it('omits actionUrl when caseId is missing', () => {
      const result = getInAppTemplate('new-message', {});
      expect(result.actionUrl).toBeUndefined();
    });
  });

  describe('project-exploratory-requested', () => {
    it('returns the title, body, and action url', () => {
      const result = getInAppTemplate('project-exploratory-requested', {
        title: 'CPQ implementation',
        projectRequestId: 'req-1',
      });
      expect(result).toEqual({
        title: 'Book your exploratory call',
        body: 'Balo wants a quick call about "CPQ implementation"',
        actionUrl: '/projects/req-1',
      });
    });

    it('falls back when the title is missing and omits the url without an id', () => {
      const result = getInAppTemplate('project-exploratory-requested', {});
      expect(result.body).toBe('Balo wants a quick call about "your project"');
      expect(result.actionUrl).toBeUndefined();
    });
  });

  describe('project-eoi-submitted', () => {
    it('returns the title, body (with expert name), and action url', () => {
      const result = getInAppTemplate('project-eoi-submitted', {
        title: 'CPQ implementation',
        expertName: 'Priya Nair',
        projectRequestId: 'req-1',
      });
      expect(result).toEqual({
        title: 'An expert is interested',
        body: 'Priya Nair expressed interest in "CPQ implementation"',
        actionUrl: '/projects/req-1',
      });
    });

    it('falls back when expertName/title are missing and omits the url without an id', () => {
      const result = getInAppTemplate('project-eoi-submitted', {});
      expect(result.body).toBe('An expert expressed interest in "your project"');
      expect(result.actionUrl).toBeUndefined();
    });
  });

  /**
   * ⚠ `getInAppTemplate` does NOT throw on an unknown name — it returns a generic
   * "You have a new notification". So these assert the REAL title and body: a missing or
   * misnamed template would otherwise ship meaningless copy with green CI.
   */
  describe('project-request-submitted (the expert copy)', () => {
    it('returns the title, body, and action url', () => {
      const result = getInAppTemplate('project-request-submitted', {
        title: 'Marketing Cloud migration',
        projectRequestId: 'req-9',
      });
      expect(result).toEqual({
        title: 'New project request for you',
        body: 'A client sent you a direct request for "Marketing Cloud migration"',
        actionUrl: '/projects/req-9',
      });
    });

    it('falls back when the title is missing and omits the url without an id', () => {
      const result = getInAppTemplate('project-request-submitted', {});
      expect(result.body).toBe('A client sent you a direct request for "a new project"');
      expect(result.actionUrl).toBeUndefined();
    });

    it('BAL-589: names the client company when sourceCase is set', () => {
      const result = getInAppTemplate('project-request-submitted', {
        title: 'Marketing Cloud migration',
        projectRequestId: 'req-9',
        company: { name: 'Northwind Industrial' },
        sourceCase: { title: 'Flow interview loop' },
      });
      expect(result).toEqual({
        title: 'New project request for you',
        body: 'Northwind Industrial wants to turn "Flow interview loop" into a project.',
        actionUrl: '/projects/req-9',
      });
    });

    it('BAL-589: falls back to "A client" when the company is absent', () => {
      const result = getInAppTemplate('project-request-submitted', {
        sourceCase: { title: 'Flow interview loop' },
      });
      expect(result.body).toBe('A client wants to turn "Flow interview loop" into a project.');
    });
  });

  describe('project-request-submitted-admin (the Balo staff copy)', () => {
    it('names the company, says TRIAGE, and links to the admin board', () => {
      const result = getInAppTemplate('project-request-submitted-admin', {
        title: 'Marketing Cloud migration',
        company: { name: 'Northwind Industrial' },
        projectRequestId: 'req-9',
      });
      expect(result).toEqual({
        title: 'New request needs triage',
        body: 'Northwind Industrial sent a direct request: "Marketing Cloud migration"',
        // ⚠ NOT /admin/project-requests — that route does not exist.
        actionUrl: '/projects?lens=admin',
      });
    });

    it('⚠ differs from the expert copy — a shared template would misaddress one audience', () => {
      const data = { title: 'Marketing Cloud migration', company: { name: 'Northwind' } };
      const expert = getInAppTemplate('project-request-submitted', data);
      const admin = getInAppTemplate('project-request-submitted-admin', data);
      expect(admin.title).not.toBe(expert.title);
      expect(admin.body).not.toBe(expert.body);
    });

    it('degrades to a neutral party name when the company is absent', () => {
      const result = getInAppTemplate('project-request-submitted-admin', {
        title: 'Marketing Cloud migration',
      });
      expect(result.body).toBe('A client sent a direct request: "Marketing Cloud migration"');
    });
  });

  describe('project-expert-invited', () => {
    it('returns the title, body, and action url', () => {
      const result = getInAppTemplate('project-expert-invited', {
        title: 'CPQ implementation',
        projectRequestId: 'req-1',
      });
      expect(result).toEqual({
        title: "You're invited to a project",
        body: 'Balo invited you to express interest in "CPQ implementation"',
        actionUrl: '/projects/req-1',
      });
    });

    it('falls back when the title is missing and omits the url without an id', () => {
      const result = getInAppTemplate('project-expert-invited', {});
      expect(result.body).toBe('Balo invited you to express interest in "a new project"');
      expect(result.actionUrl).toBeUndefined();
    });
  });

  describe('project-proposal-requested', () => {
    it('returns the title, body, and action url', () => {
      const result = getInAppTemplate('project-proposal-requested', {
        title: 'CPQ implementation',
        projectRequestId: 'req-1',
      });
      expect(result).toEqual({
        title: 'Proposal requested',
        body: 'The client requested your proposal for "CPQ implementation"',
        actionUrl: '/projects/req-1',
      });
    });

    it('says Balo invited the expert when invitedToPropose is set (BAL-720)', () => {
      const result = getInAppTemplate('project-proposal-requested', {
        title: 'CPQ implementation',
        projectRequestId: 'req-1',
        invitedToPropose: true,
      });
      expect(result).toEqual({
        title: 'Proposal requested',
        body: 'Balo invited you to send a proposal for "CPQ implementation"',
        actionUrl: '/projects/req-1',
      });
    });

    it('falls back when the title is missing and omits the url without an id', () => {
      const result = getInAppTemplate('project-proposal-requested', {});
      expect(result.body).toBe('The client requested your proposal for "a project"');
      expect(result.actionUrl).toBeUndefined();
    });
  });

  describe('project-proposal-submitted-admin (BAL-720)', () => {
    it('names the submitter and company and deep-links to the Send-to-client card', () => {
      const result = getInAppTemplate('project-proposal-submitted-admin', {
        title: 'CPQ implementation',
        submitterLabel: 'Ada @ CloudPeak',
        clientCompanyName: 'Northwind',
        projectRequestId: 'req-1',
        relationshipId: 'rel-1',
      });
      expect(result).toEqual({
        title: 'Proposal ready to review',
        body: 'Ada @ CloudPeak sent a proposal for "CPQ implementation". Review it and send it to Northwind.',
        actionUrl: '/projects/req-1/proposal/rel-1',
      });
    });

    it('falls back to the request page without a relationship id, and to neutral names', () => {
      const result = getInAppTemplate('project-proposal-submitted-admin', {
        projectRequestId: 'req-1',
      });
      expect(result.body).toBe(
        'An expert sent a proposal for "a project". Review it and send it to the client.'
      );
      expect(result.actionUrl).toBe('/projects/req-1');
    });

    it('omits the url without a request id', () => {
      expect(getInAppTemplate('project-proposal-submitted-admin', {}).actionUrl).toBeUndefined();
    });
  });

  describe('project-proposal-resubmitted-admin (BAL-720)', () => {
    it('names the version and deep-links to the Send-to-client card', () => {
      const result = getInAppTemplate('project-proposal-resubmitted-admin', {
        projectTitle: 'CPQ implementation',
        submitterLabel: 'Ada',
        clientCompanyName: 'Northwind',
        version: 3,
        projectRequestId: 'req-1',
        relationshipId: 'rel-1',
      });
      expect(result).toEqual({
        title: 'Updated proposal ready to review',
        body: 'Ada sent an updated proposal (v3) for "CPQ implementation". Review it and send it to Northwind.',
        actionUrl: '/projects/req-1/proposal/rel-1',
      });
    });

    it('drops the version when it is absent', () => {
      const result = getInAppTemplate('project-proposal-resubmitted-admin', {});
      expect(result.body).toBe(
        'An expert sent an updated proposal for "a project". Review it and send it to the client.'
      );
    });
  });

  describe('project-proposal-requested-client', () => {
    it('returns the client heads-up title, body, and action url (BAL-315)', () => {
      const result = getInAppTemplate('project-proposal-requested-client', {
        title: 'CPQ implementation',
        projectRequestId: 'req-1',
      });
      expect(result).toEqual({
        title: 'Proposal requested for you',
        body: 'Balo asked an expert to send a proposal for "CPQ implementation"',
        actionUrl: '/projects/req-1',
      });
    });

    it('falls back to "your project" when the title is missing and omits the url without an id', () => {
      const result = getInAppTemplate('project-proposal-requested-client', {});
      expect(result.body).toBe('Balo asked an expert to send a proposal for "your project"');
      expect(result.actionUrl).toBeUndefined();
    });
  });

  describe('project-proposal-submitted', () => {
    it('returns the title, body (with expert name), and action url', () => {
      const result = getInAppTemplate('project-proposal-submitted', {
        title: 'CPQ implementation',
        expertName: 'Priya Nair',
        projectRequestId: 'req-1',
      });
      expect(result).toEqual({
        title: 'Proposal received',
        body: 'Priya Nair sent a proposal for "CPQ implementation"',
        actionUrl: '/projects/req-1',
      });
    });

    it('falls back when expertName/title are missing and omits the url without an id', () => {
      const result = getInAppTemplate('project-proposal-submitted', {});
      expect(result.body).toBe('Your expert sent a proposal for "a project"');
      expect(result.actionUrl).toBeUndefined();
    });
  });

  describe('project-proposal-accepted', () => {
    it('returns the winning-expert title, body, and action url', () => {
      const result = getInAppTemplate('project-proposal-accepted', {
        title: 'CPQ implementation',
        projectRequestId: 'req-1',
      });
      expect(result).toEqual({
        title: 'Proposal accepted',
        body: 'Your proposal for "CPQ implementation" was accepted',
        actionUrl: '/projects/req-1',
      });
    });

    it('falls back when the title is missing and omits the url without an id', () => {
      const result = getInAppTemplate('project-proposal-accepted', {});
      expect(result.body).toBe('Your proposal for "a project" was accepted');
      expect(result.actionUrl).toBeUndefined();
    });
  });

  describe('project-kickoff-approved-expert', () => {
    it('returns the expert title, body, and action url', () => {
      const result = getInAppTemplate('project-kickoff-approved-expert', {
        title: 'CPQ implementation',
        projectRequestId: 'req-1',
      });
      expect(result).toEqual({
        title: 'Kickoff approved',
        body: 'Kickoff approved for "CPQ implementation" — time to deliver',
        actionUrl: '/projects/req-1',
      });
    });

    it('falls back when the title is missing and omits the url without an id', () => {
      const result = getInAppTemplate('project-kickoff-approved-expert', {});
      expect(result.body).toBe('Kickoff approved for "a project" — time to deliver');
      expect(result.actionUrl).toBeUndefined();
    });
  });

  describe('project-kickoff-approved-client', () => {
    it('returns the client title, body (with expert name), and action url', () => {
      const result = getInAppTemplate('project-kickoff-approved-client', {
        title: 'CPQ implementation',
        expertName: 'Priya Nair',
        projectRequestId: 'req-1',
      });
      expect(result).toEqual({
        title: 'Kickoff approved',
        body: 'Priya Nair is ready — kickoff approved for "CPQ implementation"',
        actionUrl: '/projects/req-1',
      });
    });

    it('falls back when expertName/title are missing and omits the url without an id', () => {
      const result = getInAppTemplate('project-kickoff-approved-client', {});
      expect(result.body).toBe('Your expert is ready — kickoff approved for "a project"');
      expect(result.actionUrl).toBeUndefined();
    });
  });

  describe('project-proposal-not-selected', () => {
    it('returns the not-selected title, body, and action url', () => {
      const result = getInAppTemplate('project-proposal-not-selected', {
        title: 'CPQ implementation',
        projectRequestId: 'req-1',
      });
      expect(result).toEqual({
        title: 'Proposal not selected',
        body: 'The client chose another proposal for "CPQ implementation"',
        actionUrl: '/projects/req-1',
      });
    });

    it('falls back when the title is missing and omits the url without an id', () => {
      const result = getInAppTemplate('project-proposal-not-selected', {});
      expect(result.body).toBe('The client chose another proposal for "a project"');
      expect(result.actionUrl).toBeUndefined();
    });
  });

  describe('project-proposal-accepted-admin', () => {
    it('returns the ops title, body (with "client @ company" + formatted price), and action url', () => {
      const result = getInAppTemplate('project-proposal-accepted-admin', {
        clientName: 'Dana Whitfield',
        clientCompanyName: 'Acme Corp',
        title: 'CPQ implementation',
        priceCents: 120000,
        currency: 'aud',
        projectRequestId: 'req-1',
      });
      expect(result).toEqual({
        title: 'Proposal accepted — raise invoice',
        body: 'Dana Whitfield @ Acme Corp accepted a proposal for "CPQ implementation" (AUD 1,200)',
        actionUrl: '/projects/req-1',
      });
    });

    it('degrades to the bare client name when clientCompanyName is absent', () => {
      const result = getInAppTemplate('project-proposal-accepted-admin', {
        clientName: 'Dana Whitfield',
        title: 'CPQ implementation',
        priceCents: 120000,
        currency: 'aud',
        projectRequestId: 'req-1',
      });
      expect(result.body).toBe(
        'Dana Whitfield accepted a proposal for "CPQ implementation" (AUD 1,200)'
      );
    });

    it('falls back gracefully when client name, company, price, and currency are missing', () => {
      const result = getInAppTemplate('project-proposal-accepted-admin', {
        title: 'CPQ implementation',
      });
      expect(result.body).toBe('A client accepted a proposal for "CPQ implementation" (an amount)');
      expect(result.actionUrl).toBeUndefined();
    });

    it('renders the currency code alone when the price is non-numeric', () => {
      const result = getInAppTemplate('project-proposal-accepted-admin', {
        clientName: 'Dana',
        title: 'CPQ',
        priceCents: 'oops',
        currency: 'usd',
        projectRequestId: 'req-1',
      });
      expect(result.body).toBe('Dana accepted a proposal for "CPQ" (USD)');
    });
  });

  describe('conversation-message-posted', () => {
    it('renders sender + preview with the REQUEST action url on the relationship arm', () => {
      const result = getInAppTemplate('conversation-message-posted', {
        senderName: 'Priya Nair',
        preview: 'Quick question about the CPQ scope',
        contextType: 'relationship',
        projectRequestId: 'req-1',
      });
      expect(result).toEqual({
        title: 'New message',
        body: 'Priya Nair: Quick question about the CPQ scope',
        actionUrl: '/projects/req-1',
      });
    });

    /**
     * ⚠ BAL-424: the deep link is CHOSEN BY THE ANCHOR. A Case has no request, so the old
     * unconditional `/projects/${projectRequestId}` produced a dead link for exactly the
     * surface this event was generalised for.
     */
    it('deep-links the ENGAGEMENT on the engagement arm', () => {
      const result = getInAppTemplate('conversation-message-posted', {
        senderName: 'Priya Nair',
        preview: 'On the migration plan',
        contextType: 'engagement',
        engagementId: 'eng-1',
      });
      expect(result.actionUrl).toBe('/engagements/eng-1');
    });

    it('falls back to contextId when the engagement arm omits engagementId', () => {
      const result = getInAppTemplate('conversation-message-posted', {
        contextType: 'engagement',
        contextId: 'eng-2',
      });
      expect(result.actionUrl).toBe('/engagements/eng-2');
    });

    it('falls back when fields are missing and omits the url without an id', () => {
      const result = getInAppTemplate('conversation-message-posted', {});
      expect(result.body).toBe('Someone: sent you a message');
      expect(result.actionUrl).toBeUndefined();
    });
  });

  describe('conversation-file-shared', () => {
    it('renders sender + file name with the REQUEST action url on the relationship arm', () => {
      const result = getInAppTemplate('conversation-file-shared', {
        senderName: 'Dana Whitfield',
        fileName: 'price-book-export.xlsx',
        contextType: 'relationship',
        projectRequestId: 'req-1',
      });
      expect(result).toEqual({
        title: 'New file shared',
        body: 'Dana Whitfield shared price-book-export.xlsx',
        actionUrl: '/projects/req-1',
      });
    });

    it('deep-links the ENGAGEMENT on the engagement arm', () => {
      const result = getInAppTemplate('conversation-file-shared', {
        senderName: 'Dana Whitfield',
        fileName: 'notes.pdf',
        contextType: 'engagement',
        engagementId: 'eng-1',
      });
      expect(result.actionUrl).toBe('/engagements/eng-1');
    });

    it('falls back when fields are missing and omits the url without an id', () => {
      const result = getInAppTemplate('conversation-file-shared', {});
      expect(result.body).toBe('Someone shared a file');
      expect(result.actionUrl).toBeUndefined();
    });
  });

  describe('project-billing-reminder-owner (BAL-324)', () => {
    it('renders the owner "complete billing" prompt with the request action url', () => {
      const result = getInAppTemplate('project-billing-reminder-owner', {
        title: 'CPQ implementation',
        projectRequestId: 'req-1',
      });
      expect(result).toEqual({
        title: 'Complete your billing details',
        body: 'Add your billing details to kick off "CPQ implementation"',
        actionUrl: '/projects/req-1',
      });
    });

    it('falls back when fields are missing and omits the url without an id', () => {
      const result = getInAppTemplate('project-billing-reminder-owner', {});
      expect(result.body).toBe('Add your billing details to kick off "your project"');
      expect(result.actionUrl).toBeUndefined();
    });
  });

  describe('project-billing-reminder-creator (BAL-324)', () => {
    it('renders the creator FYI with the request action url', () => {
      const result = getInAppTemplate('project-billing-reminder-creator', {
        title: 'CPQ implementation',
        projectRequestId: 'req-1',
      });
      expect(result).toEqual({
        title: 'Billing details still needed',
        body: '"CPQ implementation" is on hold until your company\'s billing details are added',
        actionUrl: '/projects/req-1',
      });
    });

    it('falls back when fields are missing and omits the url without an id', () => {
      const result = getInAppTemplate('project-billing-reminder-creator', {});
      expect(result.actionUrl).toBeUndefined();
    });
  });

  describe('billing-details-confirmed-admin (BAL-323)', () => {
    it('renders the company name, ready-to-invoice body, and deep link', () => {
      const result = getInAppTemplate('billing-details-confirmed-admin', {
        companyName: 'Acme Pty Ltd',
        projectRequestId: 'req-1',
      });
      expect(result).toEqual({
        title: 'Billing details confirmed',
        body: 'Billing details confirmed for Acme Pty Ltd — ready to invoice.',
        actionUrl: '/projects/req-1',
      });
    });

    it('falls back when the company name is missing and omits the url without an id', () => {
      const result = getInAppTemplate('billing-details-confirmed-admin', {});
      expect(result.body).toBe('Billing details confirmed for a company — ready to invoice.');
      expect(result.actionUrl).toBeUndefined();
    });
  });

  describe('calendar-subscription-lapse-admin (BAL-468)', () => {
    it('renders ALL THREE arm counts in the body', () => {
      const result = getInAppTemplate('calendar-subscription-lapse-admin', {
        expiringCount: 3,
        unconfirmedCount: 1,
        unsubscribedConnectionCount: 2,
      });
      expect(result).toEqual({
        title: 'Calendar subscriptions need attention',
        body: '3 calendar subscription(s) expire within 48 hours, 1 have never been confirmed by the calendar provider, and 2 connection(s) have none — the renewal sweep may be falling behind.',
      });
    });

    it('⚠ an arm-2-ONLY alert does not render as "0 … and 0 …"', () => {
      // The monitor alerts on count > 0 in ANY arm. Before PR #223's review, this template
      // rendered only arms 1 and 3, so an alert fired purely by arm 2 produced a notification
      // whose own numbers said nothing was wrong — while the log.error paging signal beside it
      // carried all three. This is the regression guard for that.
      const result = getInAppTemplate('calendar-subscription-lapse-admin', {
        expiringCount: 0,
        unconfirmedCount: 4,
        unsubscribedConnectionCount: 0,
      });
      expect(result.body).toContain('4 have never been confirmed');
    });

    it('degrades every field to 0 on empty data — never NaN/undefined', () => {
      const result = getInAppTemplate('calendar-subscription-lapse-admin', {});
      expect(result.body).toBe(
        '0 calendar subscription(s) expire within 48 hours, 0 have never been confirmed by the calendar provider, and 0 connection(s) have none — the renewal sweep may be falling behind.'
      );
      expect(result.actionUrl).toBeUndefined();
    });
  });

  describe('credit-dormancy-reminder (BAL-380)', () => {
    it('renders the 60-day copy with the formatted balance + short date', () => {
      const result = getInAppTemplate('credit-dormancy-reminder', {
        window: 60,
        balanceMinor: 34700,
        expiresAt: '2027-07-12T00:00:00.000Z',
      });
      expect(result).toEqual({
        title: 'Your balance is still here',
        body: 'A$347.00, available until 12 Jul 2027. Any activity keeps it going.',
        actionUrl: '/experts',
      });
    });

    it('renders the 30-day copy with the date in the title', () => {
      const result = getInAppTemplate('credit-dormancy-reminder', {
        window: 30,
        balanceMinor: 34700,
        expiresAt: '2027-07-12T00:00:00.000Z',
      });
      expect(result).toEqual({
        title: 'Your balance stays available until 12 Jul 2027',
        body: 'A$347.00 is still here. A good time to put it to use.',
        actionUrl: '/experts',
      });
    });

    it('defaults to the 60-day variant and degrades a missing balance to A$0.00', () => {
      const result = getInAppTemplate('credit-dormancy-reminder', {
        expiresAt: '2027-07-12T00:00:00.000Z',
      });
      expect(result.title).toBe('Your balance is still here');
      expect(result.body).toContain('A$0.00');
    });
  });

  describe('credit-balance-expired (BAL-380)', () => {
    it('renders the soft, provisional copy with no balance figure', () => {
      const result = getInAppTemplate('credit-balance-expired', {
        expiresAt: '2027-07-12T00:00:00.000Z',
      });
      expect(result).toEqual({
        title: 'About your balance',
        body: 'Your balance reached its expiry date. Add credit to pick back up anytime.',
        actionUrl: '/settings/billing',
      });
      expect(result.body).not.toMatch(/A\$\d/);
    });
  });

  describe('credit-saved-card-detached (BAL-521 §3)', () => {
    it('stripe_webhook + known card: names the bank/card provider, deep-links to billing settings', () => {
      const result = getInAppTemplate('credit-saved-card-detached', {
        source: 'stripe_webhook',
        cardBrand: 'visa',
        cardLast4: '4242',
        modeReconciled: false,
        previousLowBalanceMode: 'notify_only',
      });
      expect(result).toEqual({
        title: 'Your saved card was removed',
        body: 'Your saved Visa ending 4242 was removed by your bank or card provider. You were already on Just notify me, so nothing else changed.',
        actionUrl: '/settings/billing',
      });
    });

    it('stripe_webhook + unknown card degrades to the card-less lead sentence', () => {
      const result = getInAppTemplate('credit-saved-card-detached', {
        source: 'stripe_webhook',
        modeReconciled: false,
      });
      expect(result.body).toContain('Your saved card was removed by your bank or card provider.');
    });

    it('user_initiated names the actor "@ company" and reconciles a card-backed mode off', () => {
      const result = getInAppTemplate('credit-saved-card-detached', {
        source: 'user_initiated',
        detachedByLabel: 'Dana @ Northwind Industrial',
        cardBrand: 'mastercard',
        cardLast4: '0005',
        modeReconciled: true,
        previousLowBalanceMode: 'auto_topup',
      });
      expect(result).toEqual({
        title: 'Saved card removed',
        body: "Dana @ Northwind Industrial removed the saved card — the Mastercard ending 0005. Auto top-up is now off — you're on Just notify me. Add a card in Billing settings to turn it back on.",
        actionUrl: '/settings/billing',
      });
    });

    it('user_initiated falls back to "A teammate" when no actor name resolved', () => {
      const result = getInAppTemplate('credit-saved-card-detached', {
        source: 'user_initiated',
        modeReconciled: false,
      });
      expect(result.body).toContain('A teammate removed the saved card.');
    });

    it('names WHICH card-backed mode went off — keep_going, not auto_topup', () => {
      const result = getInAppTemplate('credit-saved-card-detached', {
        source: 'stripe_webhook',
        modeReconciled: true,
        previousLowBalanceMode: 'keep_going',
      });
      expect(result.body).toContain('Keep me going is now off');
    });
  });

  describe('engagement-case-closed-client (BAL-390)', () => {
    it('renders the resolved-close record, deep-linked to the MEETING RECAP', () => {
      const result = getInAppTemplate('engagement-case-closed-client', {
        caseTitle: 'Flow interview stuck on a record-triggered loop',
        closedDate: '3 Aug',
        closeReason: 'resolved',
        engagementId: 'eng-1',
        meetingId: 'mtg-1',
      });
      expect(result).toEqual({
        title: 'Case closed',
        body: "'Flow interview stuck on a record-triggered loop' is wrapped up as of 3 Aug. Everything from it stays here whenever you need it.",
        // NOT `/engagements/eng-1` — that route 404s for a CASE by construction (BAL-388).
        actionUrl: '/meetings/mtg-1?from=notification',
      });
    });

    it('renders NO actionUrl when the payload carries no meetingId', () => {
      const result = getInAppTemplate('engagement-case-closed-client', {
        caseTitle: 'Apex CPU limit',
        closedDate: '3 Aug',
        closeReason: 'resolved',
        engagementId: 'eng-9',
      });
      expect(result.actionUrl).toBeUndefined();
    });

    it('states the rule as a plain fact, under its own title, when the case closed automatically', () => {
      const result = getInAppTemplate('engagement-case-closed-client', {
        caseTitle: 'Apex CPU limit',
        closedDate: '3 Aug',
        closeReason: 'auto_inactive',
        engagementId: 'eng-2',
      });
      expect(result.title).toBe("We've closed this case");
      expect(result.body).toBe(
        "'Apex CPU limit' has had no consultations, bookings or messages for 30 days, so we closed it out on 3 Aug rather than leave it hanging."
      );
      expect(result.body).not.toContain('quiet');
    });

    it('carries NO star row and NO review token — those live in the email only', () => {
      const result = getInAppTemplate('engagement-case-closed-client', {
        caseTitle: 'Apex CPU limit',
        closedDate: '3 Aug',
        closeReason: 'resolved',
        engagementId: 'eng-3',
        reviewToken: 'raw-token-value-that-must-not-render',
      });
      expect(JSON.stringify(result)).not.toContain('raw-token-value');
      expect(JSON.stringify(result)).not.toContain('/review/');
    });

    it('degrades gracefully with no payload fields', () => {
      const result = getInAppTemplate('engagement-case-closed-client', {});
      expect(result.title).toBe('Case closed');
      expect(result.body).toContain("'Your case'");
      expect(result.body).toContain('today');
      expect(result.actionUrl).toBeUndefined();
    });

    /**
     * BAL-572 — pinning test, no code change: the client in-app body never had rating
     * copy to begin with (the star row and its token live in the email only), so a tokenless
     * `auto_inactive` close carries no rating content by construction, same as every other
     * `engagement-case-closed-client` render.
     */
    it('carries no rating copy for a tokenless auto_inactive close', () => {
      const result = getInAppTemplate('engagement-case-closed-client', {
        caseTitle: 'Apex CPU limit',
        closedDate: '3 Aug',
        closeReason: 'auto_inactive',
        engagementId: 'eng-4',
      });
      expect(result.body).not.toContain('Thanks for rating');
      expect(result.body).not.toContain('★');
      expect(result.body).not.toContain('/review/');
    });
  });

  describe('case-opened-by-message-expert (BAL-705)', () => {
    it('titles with the person @ company, bodies with the case title, links to the case', () => {
      expect(
        getInAppTemplate('case-opened-by-message-expert', {
          clientName: 'Dana Whitfield',
          clientCompanyName: 'Northwind Industrial',
          caseTitle: 'Flow interview loop',
          engagementId: 'eng-1',
        })
      ).toEqual({
        title: 'Dana Whitfield @ Northwind Industrial sent you a message',
        body: 'Flow interview loop',
        actionUrl: '/cases/eng-1',
      });
    });

    it('titles with the person alone for a null company (a personal workspace)', () => {
      expect(
        getInAppTemplate('case-opened-by-message-expert', {
          clientName: 'Dana Whitfield',
          clientCompanyName: null,
          caseTitle: 'Flow interview loop',
          engagementId: 'eng-1',
        }).title
      ).toBe('Dana Whitfield sent you a message');
    });

    it('degrades on an empty payload', () => {
      const result = getInAppTemplate('case-opened-by-message-expert', {});
      expect(result.title).not.toBe('Notification');
      expect(result.actionUrl).toBe('/cases/');
    });
  });

  describe('engagement-case-closed-expert (BAL-572)', () => {
    it('names the client company, states the day count, and reads as tidying up', () => {
      const result = getInAppTemplate('engagement-case-closed-expert', {
        caseTitle: 'Flow interview stuck on a loop',
        clientCompanyName: 'Northwind Industrial',
        closedDate: '3 Aug',
        engagementId: 'eng-1',
      });
      expect(result).toEqual({
        title: "We've closed this case",
        body: "'Flow interview stuck on a loop' with Northwind Industrial has had no consultations, bookings or messages for 30 days, so we closed it out on 3 Aug rather than leave it hanging.",
        actionUrl: '/cases/eng-1',
      });
      expect(result.body).not.toContain('quiet');
    });

    it('deep-links to the CASE, never the recap or the engagements route', () => {
      const result = getInAppTemplate('engagement-case-closed-expert', {
        caseTitle: 'Apex CPU limit',
        engagementId: 'eng-5',
      });
      expect(result.actionUrl).toBe('/cases/eng-5');
    });

    it('appends the worked-consultations clause only at count 1+', () => {
      const zero = getInAppTemplate('engagement-case-closed-expert', {
        caseTitle: 'Apex CPU limit',
        engagementId: 'eng-6',
        consultationCount: 0,
      });
      expect(zero.body).not.toContain('You worked on it');

      const three = getInAppTemplate('engagement-case-closed-expert', {
        caseTitle: 'Apex CPU limit',
        engagementId: 'eng-6',
        consultationCount: 3,
      });
      expect(three.body).toContain('You worked on it across 3 consultations.');
    });

    it('spells out a count of 1 as "one" — identical wording to the expert EMAIL, never "1"', () => {
      const one = getInAppTemplate('engagement-case-closed-expert', {
        caseTitle: 'Apex CPU limit',
        engagementId: 'eng-6',
        consultationCount: 1,
      });
      expect(one.body).toContain('You worked on it across one consultation.');
      expect(one.body).not.toContain('across 1 consultation');
    });

    it('degrades gracefully with no payload fields', () => {
      const result = getInAppTemplate('engagement-case-closed-expert', {});
      expect(result.title).toBe("We've closed this case");
      expect(result.body).toContain("'A case'");
      expect(result.body).toContain('The client');
      expect(result.body).toContain('today');
      expect(result.actionUrl).toBe('/cases/');
    });
  });

  /**
   * BAL-388 — the recap's PRIMARY in-app entry point. `getInAppTemplate` silently falls back to
   * a generic notice for an unknown name, so an untested arm degrades to a meaningless
   * notification with a green CI: these assert the REAL title, body and deep link.
   */
  describe('recap-ready (BAL-387 / BAL-388)', () => {
    it('deep-links the MEETING recap and tags the entry source', () => {
      const result = getInAppTemplate('recap-ready', {
        meetingId: 'mtg-1',
        actionItemCount: 2,
        summaryHeadline: 'Agreed to migrate CPQ config.',
      });
      expect(result).toEqual({
        title: 'Session recap ready',
        body: 'Agreed to migrate CPQ config. · 2 action items',
        actionUrl: '/meetings/mtg-1?from=notification',
      });
    });

    it('uses the singular action-item noun for exactly one', () => {
      const result = getInAppTemplate('recap-ready', { meetingId: 'mtg-2', actionItemCount: 1 });
      expect(result.body).toBe('Your session summary is ready · 1 action item.');
    });

    it('renders NO actionUrl when the payload carries no meetingId', () => {
      const result = getInAppTemplate('recap-ready', { actionItemCount: 0 });
      expect(result.actionUrl).toBeUndefined();
      expect(result.title).toBe('Session recap ready');
    });
  });

  /**
   * BAL-408 — the same-party "a guest was added" FYI.
   *
   * ⚠⚠ THE POINT OF THIS BLOCK IS THAT A MISSING IN-APP TEMPLATE DOES NOT THROW. `getInAppTemplate`
   * returns the generic `{ title: 'Notification', body: 'You have a new notification' }`
   * fallback for any unregistered name, so a rule that names a template nobody wrote ships
   * green through typecheck, lint and the rules test — and degrades silently in production
   * into a notification bell that says nothing. Asserting the REAL strings (and explicitly
   * refuting the fallback) is the only thing that catches it.
   */
  describe('meeting-guest-added (BAL-408)', () => {
    const FALLBACK = { title: 'Notification', body: 'You have a new notification' };

    it('⚠ returns the REAL title and body — NOT the generic missing-template fallback', () => {
      const result = getInAppTemplate('meeting-guest-added', {
        guestDisplayName: 'Dana',
        meetingTitle: 'CPQ implementation',
      });

      expect(result).toEqual({
        title: 'Someone new is joining',
        body: 'Dana was added to CPQ implementation.',
      });
      expect(result).not.toEqual(FALLBACK);
      expect(result.title).not.toBe(FALLBACK.title);
      expect(result.body).not.toBe(FALLBACK.body);
    });

    it('falls back to the neutral noun for a nameless guest — NEVER to an address', () => {
      // `announceInvites` already substitutes "A guest" for a null name; this is the second
      // line of the same defence, for a publisher that omits the key entirely.
      const result = getInAppTemplate('meeting-guest-added', {
        meetingTitle: 'CPQ implementation',
      });

      expect(result.body).toBe('Someone was added to CPQ implementation.');
      expect(result.body).not.toContain('@');
    });

    it('falls back to a generic meeting noun when the title did not resolve', () => {
      const result = getInAppTemplate('meeting-guest-added', { guestDisplayName: 'Dana' });

      expect(result.body).toBe('Dana was added to your consultation.');
      expect(result).not.toEqual(FALLBACK);
    });

    it('degrades on an entirely empty payload without reaching the fallback', () => {
      const result = getInAppTemplate('meeting-guest-added', {});

      expect(result.body).toBe('Someone was added to your consultation.');
      expect(result).not.toEqual(FALLBACK);
    });

    it('⚠ carries NO actionUrl — there is no meeting surface to deep-link to yet', () => {
      // BAL-421 / BAL-132 own that surface. A link to nowhere is worse than none.
      const result = getInAppTemplate('meeting-guest-added', {
        guestDisplayName: 'Dana',
        meetingTitle: 'CPQ implementation',
      });

      expect(result.actionUrl).toBeUndefined();
    });

    it('⚠ never renders an email address or a join token, even when handed one', () => {
      // The publisher does not send either; this pins that a future one that did would not
      // have them surface on a shared, same-party in-app card.
      const result = getInAppTemplate('meeting-guest-added', {
        guestDisplayName: 'Dana',
        meetingTitle: 'CPQ implementation',
        recipientEmail: 'dana@northwind.example',
        joinToken: 'raw-token-value-that-must-not-render',
      });

      expect(JSON.stringify(result)).not.toContain('dana@northwind.example');
      expect(JSON.stringify(result)).not.toContain('raw-token-value');
    });
  });

  describe('calendar-drift-reverted (BAL-656)', () => {
    it('words the moved variant and links to the call', () => {
      expect(
        getInAppTemplate('calendar-drift-reverted', {
          change: 'moved',
          managePath: '/cases/c1',
          canProposeNewTime: true,
        })
      ).toEqual({
        title: 'This call is still booked',
        body: "You moved this call in your calendar, so we've put it back. To change it, propose a new time in Balo.",
        actionUrl: '/cases/c1',
      });
    });

    it('words the deleted variant', () => {
      const result = getInAppTemplate('calendar-drift-reverted', {
        change: 'deleted',
        managePath: '/meetings/m1',
        canProposeNewTime: false,
      });
      expect(result.body).toBe(
        "You removed this call from your calendar, so we've added it back. To change it, get in touch through the conversation for this call or with Balo."
      );
      expect(result.actionUrl).toBe('/meetings/m1');
    });

    it('has no provider word and no time', () => {
      const result = getInAppTemplate('calendar-drift-reverted', {
        change: 'moved',
        managePath: '/x',
      });
      expect(result.body).not.toMatch(/google|microsoft|outlook/i);
      expect(result.body).not.toMatch(/\d{1,2}:\d{2}/);
    });
  });

  describe('calendar-reconnect-required (BAL-396 §7)', () => {
    it('names the Google label and deep-links to the calendar settings tab', () => {
      const result = getInAppTemplate('calendar-reconnect-required', { provider: 'google' });
      expect(result).toEqual({
        title: 'Reconnect your calendar',
        body: "Balo lost access to your Google Calendar. We can't check it for busy time, so bookings with you are paused until it's reconnected.",
        actionUrl: '/expert/settings?tab=schedule',
      });
    });

    it('never claims a search or public-profile pause, nor any reassurance that bookings continue', () => {
      const result = getInAppTemplate('calendar-reconnect-required', { provider: 'google' });
      expect(result.body).not.toMatch(/stopped appearing in search/i);
      expect(result.body).not.toMatch(/public profile link is on hold/i);
      expect(result.body).not.toMatch(/search/i);
      expect(result.body).not.toMatch(/still covering/i);
      expect(result.body).not.toMatch(/isn't being checked/i);
      expect(result.body).not.toMatch(/keep booking/i);
    });

    it('names the Microsoft 365 label', () => {
      const result = getInAppTemplate('calendar-reconnect-required', { provider: 'microsoft' });
      expect(result.body).toContain('Microsoft 365 calendar');
    });

    /**
     * ⚠ BAL-396 FIX ROUND — THE DOUBLED-NOUN REGRESSION TEST. "your Google Calendar
     * calendar" / "your calendar calendar" used to be PINNED as the expected string here —
     * the test asserted the bug rather than catching it. `calendarProviderLabel` now
     * composes the trailing noun itself, so no call site appends a second one.
     */
    it('degrades an unrecognised or absent provider to the generic noun, with no doubled "calendar"', () => {
      const result = getInAppTemplate('calendar-reconnect-required', {});
      expect(result.body).toContain('your calendar.');
      expect(result.body).not.toMatch(/calendar\s+calendar/i);
    });

    // Any RECONNECT_REQUIRED connection makes the busy read fail closed, so there is one message
    // for every recipient; a payload carrying a legacy split field renders the same text.
    it('renders the same message when an in-flight payload carries legacy stillSearchable', () => {
      const plain = getInAppTemplate('calendar-reconnect-required', { provider: 'google' });
      const legacy = getInAppTemplate('calendar-reconnect-required', {
        provider: 'google',
        stillSearchable: true,
      });
      expect(legacy).toEqual(plain);
    });
  });

  describe('expert-searchability-lost (BAL-414)', () => {
    it('states the search de-list and names the item count', () => {
      const result = getInAppTemplate('expert-searchability-lost', {
        failingItems: ['calendar', 'payouts'],
      });
      expect(result.title).toBe("You've stopped appearing in search");
      expect(result.body).toMatch(/2 items left to finish/i);
      expect(result.actionUrl).toBe('/expert/settings');
    });

    it('omits the count suffix when failingItems is absent', () => {
      const result = getInAppTemplate('expert-searchability-lost', {});
      expect(result.body).not.toMatch(/left to finish/i);
    });

    // UX WARNING (fix round 1) — same gap as `calendar-reconnect-required`'s de-list arm.
    it('states the public-profile pause, matching the email version', () => {
      const result = getInAppTemplate('expert-searchability-lost', {});
      expect(result.body).toMatch(/public profile link is on hold/i);
    });
  });

  describe('expert-searchability-restored (BAL-414)', () => {
    it('confirms the public profile is live again and deep-links to settings', () => {
      const result = getInAppTemplate('expert-searchability-restored', {});
      expect(result).toEqual({
        title: "You're back in search",
        body: 'Your Balo search listing and public profile are live again.',
        actionUrl: '/expert/settings',
      });
    });
  });

  describe('booking-rescheduled-client (BAL-411 initiatedBy branch)', () => {
    it('defaults to the client-initiated copy when initiatedBy is absent (deploy skew)', () => {
      const result = getInAppTemplate('booking-rescheduled-client', {
        expertPartyLabel: 'CloudPeak',
        engagementId: 'engagement-123',
      });
      expect(result).toEqual({
        title: 'Consultation moved',
        body: 'Your consultation with CloudPeak was moved to a new time.',
        actionUrl: '/cases/engagement-123',
      });
    });

    it('initiatedBy=expert: "You confirmed a new time", not "was moved"', () => {
      const result = getInAppTemplate('booking-rescheduled-client', {
        expertPartyLabel: 'CloudPeak',
        engagementId: 'engagement-123',
        initiatedBy: 'expert',
      });
      expect(result.body).toBe('You confirmed a new time with CloudPeak.');
    });

    it('falls back to "Your expert" when expertPartyLabel is missing', () => {
      const result = getInAppTemplate('booking-rescheduled-client', {});
      expect(result.body).toBe('Your consultation with Your expert was moved to a new time.');
    });
  });

  describe('booking-rescheduled-expert (BAL-411 initiatedBy branch)', () => {
    it('defaults to the client-initiated copy when initiatedBy is absent (deploy skew)', () => {
      const result = getInAppTemplate('booking-rescheduled-expert', {
        clientCompanyName: 'Northwind Industrial',
        engagementId: 'engagement-456',
      });
      expect(result).toEqual({
        title: 'Booking moved',
        body: 'Northwind Industrial moved a consultation with you to a new time.',
        actionUrl: '/cases/engagement-456',
      });
    });

    it('initiatedBy=expert: "accepted your new time", not "moved a consultation"', () => {
      const result = getInAppTemplate('booking-rescheduled-expert', {
        clientCompanyName: 'Northwind Industrial',
        engagementId: 'engagement-456',
        initiatedBy: 'expert',
      });
      expect(result.body).toBe('Northwind Industrial accepted your new time.');
    });

    it('falls back to "A client" when clientCompanyName is missing', () => {
      const result = getInAppTemplate('booking-rescheduled-expert', {});
      expect(result.body).toBe('A client moved a consultation with you to a new time.');
    });
  });

  describe('booking-cancelled-client (BAL-410)', () => {
    const BASE = {
      expertPartyLabel: 'CloudPeak',
      cancelledByLabel: 'Priya Raman @ CloudPeak',
      engagementId: 'engagement-123',
    };

    it('acknowledges the client’s own act and deep-links to the case', () => {
      const result = getInAppTemplate('booking-cancelled-client', {
        ...BASE,
        cancelledBy: 'client',
      });
      expect(result).toEqual({
        title: 'Consultation cancelled',
        body: 'You cancelled your consultation with CloudPeak. Nothing was charged.',
        actionUrl: '/cases/engagement-123',
      });
    });

    it('names the PERSON who cancelled when it was not the client', () => {
      const result = getInAppTemplate('booking-cancelled-client', {
        ...BASE,
        cancelledBy: 'expert',
      });
      expect(result.body).toBe(
        'Priya Raman @ CloudPeak cancelled your consultation. Nothing was charged.'
      );
    });

    it('states the time-off reason as a neutral fact', () => {
      const result = getInAppTemplate('booking-cancelled-client', {
        ...BASE,
        cancelledBy: 'expert',
        reason: 'expert_time_off',
      });
      expect(result.body).toBe(
        'Your consultation with CloudPeak was cancelled — that time is no longer available. Nothing was charged.'
      );
    });

    /**
     * ⚠⚠ THE HOLD LINE IS THE ONE THING THIS TEMPLATE OWNS THAT NO EMAIL MAY SAY, and it must
     * appear ONLY when a hold actually moved `active → released`. `false`/absent is the
     * overwhelmingly common case (nobody joined early); claiming a release there would be a
     * money statement that is simply untrue.
     */
    it('appends the hold-release line ONLY when holdReleased is true', () => {
      const released = getInAppTemplate('booking-cancelled-client', {
        ...BASE,
        cancelledBy: 'client',
        holdReleased: true,
      });
      expect(released.body).toContain('the credit we were holding is back in your balance');
    });

    it.each([{ holdReleased: false }, {}])('omits the hold-release line for %o', (holdOverride) => {
      const result = getInAppTemplate('booking-cancelled-client', {
        ...BASE,
        cancelledBy: 'client',
        ...holdOverride,
      });
      expect(result.body).not.toContain('holding');
      expect(result.body).toContain('Nothing was charged.');
    });

    it('falls back to a safe expert label when the payload omits them', () => {
      const result = getInAppTemplate('booking-cancelled-client', {});
      expect(result.body).toBe('Your expert cancelled your consultation. Nothing was charged.');
      expect(result.actionUrl).toBeUndefined();
    });
  });

  describe('booking-cancelled-client-colleague', () => {
    const BASE = {
      expertPartyLabel: 'CloudPeak',
      cancelledByLabel: 'Dana Okoro @ Northwind Industrial',
      engagementId: 'engagement-123',
      cancelledBy: 'client',
    };

    it('⚠ names the colleague who cancelled, never "You cancelled", and deep-links to the case', () => {
      const result = getInAppTemplate('booking-cancelled-client-colleague', BASE);
      expect(result).toEqual({
        title: 'Consultation cancelled',
        body: 'Dana Okoro @ Northwind Industrial cancelled your consultation. Nothing was charged.',
        actionUrl: '/cases/engagement-123',
      });
    });

    it('appends the credit line when the hold was released', () => {
      const result = getInAppTemplate('booking-cancelled-client-colleague', {
        ...BASE,
        holdReleased: true,
      });
      expect(result.body).toBe(
        'Dana Okoro @ Northwind Industrial cancelled your consultation. Nothing was charged, and the credit we were holding is back in your balance.'
      );
    });

    it('leaves the plain client key reading "You cancelled" for the acting client', () => {
      expect(getInAppTemplate('booking-cancelled-client', BASE).body).toBe(
        'You cancelled your consultation with CloudPeak. Nothing was charged.'
      );
    });
  });

  describe('booking-cancelled-expert (BAL-410)', () => {
    const BASE = {
      clientCompanyName: 'Northwind Industrial',
      cancelledByLabel: 'Dana Okoro @ Northwind Industrial',
      engagementId: 'engagement-123',
    };

    it('acknowledges the expert’s own act', () => {
      const result = getInAppTemplate('booking-cancelled-expert', {
        ...BASE,
        cancelledBy: 'expert',
      });
      expect(result).toEqual({
        title: 'Booking cancelled',
        body: 'You cancelled a consultation with Northwind Industrial. That slot is open again.',
        actionUrl: '/cases/engagement-123',
      });
    });

    it('names the PERSON who cancelled otherwise', () => {
      const result = getInAppTemplate('booking-cancelled-expert', {
        ...BASE,
        cancelledBy: 'client',
      });
      expect(result.body).toBe(
        'Dana Okoro @ Northwind Industrial cancelled a consultation with you. That slot is open again.'
      );
    });

    /** ⚠ The hold is the CLIENT's money. The expert is never told about its state. */
    it('NEVER mentions the hold, even when one was released', () => {
      const result = getInAppTemplate('booking-cancelled-expert', {
        ...BASE,
        cancelledBy: 'client',
        holdReleased: true,
      });
      expect(result.body.toLowerCase()).not.toContain('hold');
      expect(result.body.toLowerCase()).not.toContain('balance');
    });

    it('falls back to "A client" when clientCompanyName is missing', () => {
      const result = getInAppTemplate('booking-cancelled-expert', { cancelledBy: 'expert' });
      expect(result.body).toBe(
        'You cancelled a consultation with A client. That slot is open again.'
      );
    });
  });

  describe('reschedule-proposal-sent (BAL-411)', () => {
    it('names the expert party and deep-links to the case', () => {
      const result = getInAppTemplate('reschedule-proposal-sent', {
        expertPartyLabel: 'CloudPeak',
        engagementId: 'engagement-123',
      });
      expect(result).toEqual({
        title: 'New time suggested',
        body: 'CloudPeak suggested a few other times for your consultation.',
        actionUrl: '/cases/engagement-123',
      });
    });

    it('falls back to "Your expert" when expertPartyLabel is missing', () => {
      const result = getInAppTemplate('reschedule-proposal-sent', {});
      expect(result.body).toBe('Your expert suggested a few other times for your consultation.');
    });

    it('omits actionUrl when engagementId is missing', () => {
      const result = getInAppTemplate('reschedule-proposal-sent', {});
      expect(result.actionUrl).toBeUndefined();
    });
  });

  describe('reschedule-proposal-declined (BAL-411)', () => {
    it('names the person who declined, with "@ company" on first mention', () => {
      const result = getInAppTemplate('reschedule-proposal-declined', {
        declinedByLabel: 'Priya Shah @ Northwind Industrial',
        engagementId: 'engagement-123',
      });
      expect(result).toEqual({
        title: 'Original time kept',
        body: 'Priya Shah @ Northwind Industrial kept the original time.',
        actionUrl: '/cases/engagement-123',
      });
    });

    it('falls back to "The client" when declinedByLabel is missing', () => {
      const result = getInAppTemplate('reschedule-proposal-declined', {});
      expect(result.body).toBe('The client kept the original time.');
    });
  });

  describe('reschedule-proposal-unanswered (BAL-411 / BAL-420)', () => {
    it('names the expert party and states the deadline as a helpful fact, not a countdown', () => {
      const result = getInAppTemplate('reschedule-proposal-unanswered', {
        expertPartyLabel: 'CloudPeak',
        engagementId: 'engagement-123',
      });
      expect(result).toEqual({
        title: 'A time suggestion is waiting',
        body: "CloudPeak's suggested times are still open — pick one, or keep your original booking.",
        actionUrl: '/cases/engagement-123',
      });
    });

    it('falls back to "Your expert" when expertPartyLabel is missing', () => {
      const result = getInAppTemplate('reschedule-proposal-unanswered', {});
      expect(result.body).toBe(
        "Your expert's suggested times are still open — pick one, or keep your original booking."
      );
    });
  });

  // ── BAL-283 conversation call-CTA in-app templates (round-1 W7) ────────────────────────
  //
  // 37 lines of new template code shipped with ZERO tests — an uncovered block under the ≥80%
  // new-code gate, and the place three separate copy rules (person-with-org attribution, the
  // independent-expert collapse, and the banned `'their agency'` placeholder) actually land.

  describe('availability-shared-client', () => {
    it('names the PERSON "@ party" and deep-links the conversation, never a booking deep link', () => {
      const result = getInAppTemplate('availability-shared-client', {
        expertPersonName: 'Dana Okoro',
        expertPartyLabel: 'CloudPeak',
        requestId: 'request-123',
      });
      expect(result).toEqual({
        title: 'An expert is ready to talk',
        body: 'Dana Okoro @ CloudPeak shared their availability — pick a time.',
        actionUrl: '/projects/request-123',
      });
    });

    it('an INDEPENDENT expert is named once, never "Dana Okoro @ Dana Okoro"', () => {
      const result = getInAppTemplate('availability-shared-client', {
        expertPersonName: 'Dana Okoro',
        // `expertPartyDisplayName` returns the person's OWN name for an independent expert.
        expertPartyLabel: 'Dana Okoro',
        requestId: 'request-123',
      });
      expect(result.body).toBe('Dana Okoro shared their availability — pick a time.');
    });

    it('a missing party label degrades to the bare person name — never "their agency"', () => {
      const result = getInAppTemplate('availability-shared-client', {
        expertPersonName: 'Dana Okoro',
        requestId: 'request-123',
      });
      expect(result.body).toBe('Dana Okoro shared their availability — pick a time.');
      expect(result.body).not.toContain('their agency');
    });

    it('actionUrl is undefined when requestId is absent', () => {
      const result = getInAppTemplate('availability-shared-client', {
        expertPersonName: 'Dana Okoro',
        expertPartyLabel: 'CloudPeak',
      });
      expect(result.actionUrl).toBeUndefined();
    });
  });

  describe('intro-call-booked-client', () => {
    it('names the expert party and deep-links the conversation', () => {
      const result = getInAppTemplate('intro-call-booked-client', {
        expertPartyLabel: 'CloudPeak',
        requestId: 'request-123',
      });
      expect(result).toEqual({
        title: 'Intro call confirmed',
        body: 'Your intro call with CloudPeak is confirmed.',
        actionUrl: '/projects/request-123',
      });
    });

    it('carries NO money framing — an intro call is unbilled (Ruling 2)', () => {
      const result = getInAppTemplate('intro-call-booked-client', {
        expertPartyLabel: 'CloudPeak',
        requestId: 'request-123',
      });
      expect(`${result.title} ${result.body}`).not.toMatch(/charge|\bpay\b|billed|\bcost\b|\$/i);
    });

    it('actionUrl is undefined when requestId is absent', () => {
      const result = getInAppTemplate('intro-call-booked-client', {
        expertPartyLabel: 'CloudPeak',
      });
      expect(result.actionUrl).toBeUndefined();
    });
  });

  describe('intro-call-booked-expert', () => {
    it('RETROSPECTIVE: names the PERSON "@ company", not just the company', () => {
      const result = getInAppTemplate('intro-call-booked-expert', {
        clientPersonName: 'Sam Reilly',
        clientCompanyName: 'Northwind Industrial',
        requestId: 'request-123',
      });
      expect(result).toEqual({
        title: 'New intro call booked',
        body: 'Sam Reilly @ Northwind Industrial booked an intro call with you.',
        actionUrl: '/projects/request-123',
      });
    });

    it('a missing company degrades to the bare person name', () => {
      const result = getInAppTemplate('intro-call-booked-expert', {
        clientPersonName: 'Sam Reilly',
        requestId: 'request-123',
      });
      expect(result.body).toBe('Sam Reilly booked an intro call with you.');
    });

    it('a missing person name degrades to "A client", never an empty "@ company"', () => {
      const result = getInAppTemplate('intro-call-booked-expert', {
        clientCompanyName: 'Northwind Industrial',
        requestId: 'request-123',
      });
      expect(result.body).toBe('A client @ Northwind Industrial booked an intro call with you.');
    });

    it('actionUrl is undefined when requestId is absent', () => {
      const result = getInAppTemplate('intro-call-booked-expert', {
        clientPersonName: 'Sam Reilly',
        clientCompanyName: 'Northwind Industrial',
      });
      expect(result.actionUrl).toBeUndefined();
    });
  });

  describe('intro-call-booked callKind (BAL-616)', () => {
    it('client: callKind "call" says "call", never "intro"', () => {
      const result = getInAppTemplate('intro-call-booked-client', {
        expertPartyLabel: 'CloudPeak',
        requestId: 'request-123',
        callKind: 'call',
      });
      expect(result).toEqual({
        title: 'Call confirmed',
        body: 'Your call with CloudPeak is confirmed.',
        actionUrl: '/projects/request-123',
      });
      expect(`${result.title} ${result.body}`.toLowerCase()).not.toContain('intro');
    });

    it('expert: callKind "call" says "call", never "intro"', () => {
      const result = getInAppTemplate('intro-call-booked-expert', {
        clientPersonName: 'Sam Reilly',
        clientCompanyName: 'Northwind Industrial',
        requestId: 'request-123',
        callKind: 'call',
      });
      expect(result).toEqual({
        title: 'New call booked',
        body: 'Sam Reilly @ Northwind Industrial booked a call with you.',
        actionUrl: '/projects/request-123',
      });
      expect(`${result.title} ${result.body}`.toLowerCase()).not.toContain('intro');
    });

    it('an absent callKind keeps the intro copy', () => {
      const client = getInAppTemplate('intro-call-booked-client', {
        expertPartyLabel: 'CloudPeak',
      });
      const expert = getInAppTemplate('intro-call-booked-expert', { clientPersonName: 'Sam' });
      expect(client.title).toBe('Intro call confirmed');
      expect(expert.title).toBe('New intro call booked');
    });
  });

  describe('unknown template', () => {
    it('returns generic fallback for unknown template name', () => {
      const result = getInAppTemplate('nonexistent', {});
      expect(result).toEqual({
        title: 'Notification',
        body: 'You have a new notification',
      });
    });
  });

  describe('project-request-closed-expert (BAL-540)', () => {
    it('names the client party and deep-links to the request', () => {
      const result = getInAppTemplate('project-request-closed-expert', {
        title: 'CPQ implementation',
        clientCompanyName: 'Acme Corp',
        projectRequestId: 'req-1',
      });
      expect(result.title).toBe('Request closed');
      expect(result.body).toContain('Acme Corp has stopped looking for an expert');
      expect(result.body).toContain('CPQ implementation');
      expect(result.actionUrl).toBe('/projects/req-1');
    });

    it('falls back when the company name is missing', () => {
      const result = getInAppTemplate('project-request-closed-expert', {
        title: 'CPQ implementation',
      });
      expect(result.body).toContain('The client has stopped looking');
      expect(result.actionUrl).toBeUndefined();
    });
  });

  describe('project-request-closed-client (BAL-540)', () => {
    it('carries the reason CATEGORY and never a note', () => {
      const result = getInAppTemplate('project-request-closed-client', {
        title: 'CPQ implementation',
        reason: 'superseded',
        projectRequestId: 'req-1',
        closeNote: 'internal staff note — never render this',
      });
      expect(result.title).toBe('Request closed');
      expect(result.body).toBe(
        'We\'ve closed "CPQ implementation" — the work is now covered elsewhere.'
      );
      expect(result.body).not.toContain('internal staff note');
    });

    it('degrades an unknown reason rather than throwing', () => {
      const result = getInAppTemplate('project-request-closed-client', {
        title: 'CPQ implementation',
        reason: 'not-a-real-reason',
      });
      expect(result.body).toContain('no expert was available in time');
    });
  });

  describe('project-track-declined (BAL-540)', () => {
    it('renders the invitation-withdrawn copy at the invited stage', () => {
      const result = getInAppTemplate('project-track-declined', {
        title: 'CPQ implementation',
        clientCompanyName: 'Acme Corp',
        stage: 'invited',
        projectRequestId: 'req-1',
      });
      expect(result.title).toBe('Not proceeding');
      expect(result.body).toBe(
        'Acme Corp withdrew your invitation to "CPQ implementation". Nothing was shared with you beyond the brief.'
      );
    });

    it('renders the not-proceeding copy at a later stage', () => {
      const result = getInAppTemplate('project-track-declined', {
        title: 'CPQ implementation',
        clientCompanyName: 'Acme Corp',
        stage: 'proposal_submitted',
        projectRequestId: 'req-1',
      });
      expect(result.body).toBe(
        'Acme Corp decided not to proceed with your track on "CPQ implementation". There\'s nothing further to do here.'
      );
    });
  });

  describe('project-track-passed (BAL-604)', () => {
    const data = {
      title: 'CPQ implementation',
      clientCompanyName: 'Acme Corp',
      expertName: 'Priya Nair',
      projectRequestId: 'req-1',
      fromStatus: 'eoi_submitted',
    };

    it('renders the staff copy, naming the stage, and deep-links to the request', () => {
      const result = getInAppTemplate('project-track-passed-admin', data);
      expect(result.title).toBe('Expert passed');
      expect(result.body).toBe(
        'Priya Nair passed on “CPQ implementation” (Acme Corp) after expressing interest — Balo can invite someone else.'
      );
      expect(result.actionUrl).toBe('/projects/req-1');
    });

    it.each([
      ['invited', 'before responding to the invitation'],
      ['proposal_requested', 'after a proposal was requested'],
    ])('names the %s stage in the staff copy', (fromStatus, phrase) => {
      const result = getInAppTemplate('project-track-passed-admin', { ...data, fromStatus });
      expect(result.body).toContain(`(Acme Corp) ${phrase} —`);
    });

    it('names the direct request instead of the stage when the expert was on the direct leg', () => {
      const result = getInAppTemplate('project-track-passed-admin', { ...data, onDirectLeg: true });
      expect(result.body).toBe(
        'Priya Nair passed on “CPQ implementation” (Acme Corp) on a direct request — Balo can invite someone else.'
      );
      expect(result.body).not.toContain('expressing interest');
    });

    it('keeps the stage phrase when onDirectLeg is false', () => {
      const result = getInAppTemplate('project-track-passed-admin', {
        ...data,
        onDirectLeg: false,
      });
      expect(result.body).toContain('(Acme Corp) after expressing interest —');
    });

    it('renders the client copy and deep-links to the request', () => {
      const result = getInAppTemplate('project-track-passed-client', data);
      expect(result.title).toBe('Expert no longer available');
      expect(result.body).toBe(
        'Priya Nair is no longer available for “CPQ implementation”. Balo is looking for other experts.'
      );
      expect(result.actionUrl).toBe('/projects/req-1');
    });

    it('falls back to neutral wording and no link when the payload is sparse', () => {
      const admin = getInAppTemplate('project-track-passed-admin', {});
      expect(admin.body).toBe(
        'An expert passed on “a project” (the client) — Balo can invite someone else.'
      );
      expect(admin.actionUrl).toBeUndefined();
      const client = getInAppTemplate('project-track-passed-client', {});
      expect(client.body).toBe(
        'An expert is no longer available for “your project”. Balo is looking for other experts.'
      );
      expect(client.actionUrl).toBeUndefined();
    });
  });

  describe('project-request-owner-assigned (BAL-541)', () => {
    it('names the request title and client company, and deep-links to the request', () => {
      const result = getInAppTemplate('project-request-owner-assigned', {
        title: 'CPQ implementation',
        clientCompanyName: 'Acme Corp',
        projectRequestId: 'req-1',
      });
      expect(result.title).toBe("You're the Balo owner");
      expect(result.body).toBe("You're now the Balo owner of 'CPQ implementation' for Acme Corp.");
      expect(result.actionUrl).toBe('/projects/req-1');
    });

    it('falls back when title and client company are missing', () => {
      const result = getInAppTemplate('project-request-owner-assigned', {});
      expect(result.body).toBe("You're now the Balo owner of 'a project request' for a client.");
    });

    it('omits actionUrl when projectRequestId is absent', () => {
      const result = getInAppTemplate('project-request-owner-assigned', {
        title: 'CPQ implementation',
        clientCompanyName: 'Acme Corp',
      });
      expect(result.actionUrl).toBeUndefined();
    });
  });

  describe('change order templates (BAL-622)', () => {
    const data = {
      engagementId: 'eng-1',
      projectTitle: 'CPQ implementation',
      actorClientLabel: 'Dana @ Northwind',
      actorExpertLabel: 'Charles @ CloudPeak',
      clientCompanyName: 'Northwind',
      expertPartyLabel: 'CloudPeak',
    };
    const url = '/engagements/eng-1';

    it('requested-expert carries the note and the next step', () => {
      expect(
        getInAppTemplate('change-order-requested-expert', { ...data, note: 'Add a report' })
      ).toEqual({
        title: 'Dana @ Northwind asked for a change to CPQ implementation',
        body: '“Add a report” Propose a change if it affects scope or price, or answer it from the project page.',
        actionUrl: url,
      });
    });

    it('requested-admin names the addressed party and no amounts', () => {
      expect(getInAppTemplate('change-order-requested-admin', data)).toEqual({
        title: 'Change requested',
        body: 'CPQ implementation: Dana @ Northwind asked CloudPeak for a change.',
        actionUrl: url,
      });
    });

    it('sent-client shows the counts and the client price label', () => {
      const result = getInAppTemplate('change-order-sent-client', {
        ...data,
        linesAdded: 1,
        linesEdited: 2,
        linesRemoved: 0,
        clientPriceChangeLabel: 'A$15,625 → A$18,125 (+A$2,500)',
      });
      expect(result.title).toBe('Charles @ CloudPeak proposed a change to CPQ implementation');
      expect(result.body).toBe(
        '1 added · 2 edited. A$15,625 → A$18,125 (+A$2,500). Nothing changes unless Northwind approves it.'
      );
      expect(result.actionUrl).toBe(url);
    });

    it('sent-client reads sensibly with no counts and no label', () => {
      const result = getInAppTemplate('change-order-sent-client', data);
      expect(result.body).toBe(
        'No milestone changes. Nothing changes unless Northwind approves it.'
      );
    });

    it('sent-admin names the waiting party and no amounts', () => {
      expect(getInAppTemplate('change-order-sent-admin', data).body).toBe(
        'CPQ implementation: waiting on Northwind.'
      );
    });

    it('approved-expert is warm and carries the expert label', () => {
      const result = getInAppTemplate('change-order-approved-expert', {
        ...data,
        approvedOn: '15 Oct',
        expertPriceChangeLabel: 'A$12,500 → A$14,000',
      });
      expect(result.title).toBe('Dana @ Northwind approved your change to CPQ implementation');
      expect(result.body).toBe(
        'Approved on 15 Oct. The plan and price are updated. A$12,500 → A$14,000.'
      );
    });

    it('approved-expert on T&M says estimates, and the cap only when it moved', () => {
      const base = { ...data, approvedOn: '15 Oct', pricingMethod: 'tm' };
      expect(
        getInAppTemplate('change-order-approved-expert', {
          ...base,
          estimateChangeLabel: '56 hrs → 66 hrs (+10 hrs)',
        }).body
      ).toBe('Approved on 15 Oct. The plan and estimates are updated. 56 hrs → 66 hrs (+10 hrs).');
      expect(
        getInAppTemplate('change-order-approved-expert', {
          ...base,
          expertPriceChangeLabel: 'Cap A$10,000 → A$12,000',
          estimateChangeLabel: '56 hrs → 66 hrs (+10 hrs)',
        }).body
      ).toBe(
        'Approved on 15 Oct. The plan, estimates and cap are updated. Cap A$10,000 → A$12,000. 56 hrs → 66 hrs (+10 hrs).'
      );
    });

    it('sent-client on T&M shows the cap figure beside the estimate change', () => {
      const result = getInAppTemplate('change-order-sent-client', {
        ...data,
        pricingMethod: 'tm',
        clientPriceChangeLabel: 'New cap A$12,500 (+A$2,500)',
        estimateChangeLabel: '56 hrs → 66 hrs (+10 hrs)',
      });
      expect(result.body).toBe(
        'No milestone changes. New cap A$12,500 (+A$2,500). 56 hrs → 66 hrs (+10 hrs). Nothing changes unless Northwind approves it.'
      );
    });

    it('declined-expert carries the reason; declined-admin names the party', () => {
      const expert = getInAppTemplate('change-order-declined-expert', {
        ...data,
        reason: 'Too costly.',
      });
      expect(expert.title).toBe('Dana @ Northwind declined the change to CPQ implementation');
      expect(expert.body).toBe(
        '“Too costly.” You can propose a different change from the project page.'
      );
      expect(getInAppTemplate('change-order-declined-admin', data)).toEqual({
        title: 'Change declined',
        body: 'CPQ implementation: Northwind declined the change.',
        actionUrl: url,
      });
    });

    it('answered-client carries the answer; withdrawn-client says nothing changed', () => {
      const answered = getInAppTemplate('change-order-answered-client', {
        ...data,
        answer: 'Covered already.',
      });
      expect(answered.title).toBe('Charles @ CloudPeak answered your change request');
      expect(answered.body).toBe('“Covered already.” Nothing on the project changed.');
      expect(getInAppTemplate('change-order-withdrawn-client', data)).toEqual({
        title: 'Change withdrawn',
        body: 'Charles @ CloudPeak withdrew the proposed change to CPQ implementation. Nothing changed.',
        actionUrl: url,
      });
    });
  });
  describe('call-missed (BAL-652)', () => {
    const data = {
      engagementId: 'eng-1',
      callCaseTitle: 'Flow migration',
      callerFirstName: 'Sandy',
      callerCompanyName: 'Northwind Industrial',
      callerPersonLabel: 'Jordan Lee @ Northwind Industrial',
      ringId: 'ring-1',
      callerUserId: 'caller-1',
      startedAt: '2026-11-17T00:41:00.000Z',
      calleeTimeZone: 'Australia/Melbourne',
    };

    it('tells a client who called, when and about what, and opens the case', () => {
      expect(getInAppTemplate('call-missed-client', data)).toEqual({
        title: 'Missed call from Sandy',
        body: 'Sandy tried to reach you at 11:41 (Melbourne time) about Flow migration.',
        actionUrl: '/cases/eng-1',
        metadata: {
          callerLabel: 'Sandy',
          ringId: 'ring-1',
          callerUserId: 'caller-1',
          startedAt: '2026-11-17T00:41:00.000Z',
        },
      });
    });

    it('tells an expert the person with their company, with a neutral body', () => {
      expect(getInAppTemplate('call-missed-expert', data)).toEqual({
        title: 'Missed call from Jordan Lee @ Northwind Industrial',
        body: 'They tried to reach you at 11:41 (Melbourne time) about Flow migration.',
        actionUrl: '/cases/eng-1?reply=1',
        metadata: {
          callerLabel: 'Northwind Industrial',
          ringId: 'ring-1',
          callerUserId: 'caller-1',
          startedAt: '2026-11-17T00:41:00.000Z',
        },
      });
    });

    it('carries the caller side in the metadata so the toast can pick Reply or Call back', () => {
      expect(
        getInAppTemplate('call-missed-expert', { ...data, callerSide: 'client' }).metadata
      ).toMatchObject({ callerSide: 'client' });
      expect(
        getInAppTemplate('call-missed-client', { ...data, callerSide: 'expert' }).metadata
      ).toMatchObject({ callerSide: 'expert' });
    });

    it('shows the time in UTC when the callee zone is missing', () => {
      const body = getInAppTemplate('call-missed-client', {
        ...data,
        calleeTimeZone: undefined,
      }).body;
      expect(body).toContain('00:41 (UTC)');
    });

    it('falls back to neutral names and drops the time and action it cannot give', () => {
      expect(getInAppTemplate('call-missed-client', {})).toEqual({
        title: 'Missed call from Your expert',
        body: 'Your expert tried to reach you about your case.',
        actionUrl: undefined,
        metadata: { callerLabel: 'Your expert' },
      });
      expect(getInAppTemplate('call-missed-expert', {}).title).toBe('Missed call from Your client');
    });
  });

  describe('expert-bookable-on-case-client (BAL-707)', () => {
    it('tells the client the expert can be booked and opens the picker on the case', () => {
      expect(
        getInAppTemplate('expert-bookable-on-case-client', {
          engagementId: 'eng-1',
          expertFirstName: 'Sandy',
          caseTitle: 'Flow migration',
        })
      ).toEqual({
        title: 'You can now book a call with Sandy',
        body: 'Pick a time that suits you on Flow migration.',
        actionUrl: '/cases/eng-1?book=1&src=bookable_notice',
      });
    });

    it('degrades to neutral names', () => {
      expect(getInAppTemplate('expert-bookable-on-case-client', {}).title).toBe(
        'You can now book a call with your expert'
      );
    });
  });

  describe('call-ringing (BAL-653)', () => {
    const data = {
      meetingId: 'meet-1',
      callCaseTitle: 'Flow migration',
      callerFirstName: 'Sandy',
      callerCompanyName: 'Northwind Industrial',
      ringId: 'ring-1',
      callerUserId: 'caller-1',
      startedAt: '2026-11-17T00:41:00.000Z',
    };

    it('tells a client who is calling and about what, and opens the call room', () => {
      expect(getInAppTemplate('call-ringing-client', data)).toEqual({
        title: 'Sandy is calling',
        body: 'About Flow migration.',
        actionUrl: '/meetings/meet-1/call',
        metadata: {
          callerLabel: 'Sandy',
          ringId: 'ring-1',
          callerUserId: 'caller-1',
          startedAt: '2026-11-17T00:41:00.000Z',
        },
      });
    });

    it('names the client company to an expert, never the person', () => {
      const item = getInAppTemplate('call-ringing-expert', data);

      expect(item.title).toBe('Northwind Industrial is calling');
      expect(item.metadata).toMatchObject({ callerLabel: 'Northwind Industrial' });
    });

    it('falls back to neutral names and omits metadata ids it was not given', () => {
      expect(getInAppTemplate('call-ringing-client', {})).toEqual({
        title: 'Your expert is calling',
        body: 'About your case.',
        actionUrl: undefined,
        metadata: { callerLabel: 'Your expert' },
      });
      expect(getInAppTemplate('call-ringing-expert', {}).title).toBe('Your client is calling');
    });
  });
});
