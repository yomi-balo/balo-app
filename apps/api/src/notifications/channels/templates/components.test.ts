import { describe, it, expect } from 'vitest';
import { render } from '@react-email/render';
import {
  PROPOSAL_CHANGE_SECTIONS,
  proposalChangeSectionPhrase,
} from '@balo/shared/project-requests';
import { WelcomeEmail } from './welcome.js';
import { ApplicationSubmittedEmail } from './application-submitted.js';
import { ExpertApprovedEmail } from './expert-approved.js';
import { ExpertReferralInvitedEmail } from './expert-referral-invited.js';
import { ProjectRequestSubmittedEmail } from './project-request-submitted.js';
import { ProjectMatchRequestedEmail } from './project-match-requested.js';
import { ProjectRequestSubmittedAdminEmail } from './project-request-submitted-admin.js';
import { ProjectExploratoryRequestedEmail } from './project-exploratory-requested.js';
import { ProjectExpertInvitedEmail } from './project-expert-invited.js';
import { ProjectEoiSubmittedEmail } from './project-eoi-submitted.js';
import { ProjectProposalRequestedEmail } from './project-proposal-requested.js';
import { ProjectProposalSubmittedEmail } from './project-proposal-submitted.js';
import { ProjectProposalAcceptedEmail } from './project-proposal-accepted.js';
import {
  ProjectKickoffApprovedExpertEmail,
  ProjectKickoffApprovedClientEmail,
} from './project-kickoff-approved.js';
import { ProjectProposalNotSelectedEmail } from './project-proposal-not-selected.js';
import { ProjectChangesRequestedEmail } from './project-changes-requested.js';
import { ProjectProposalResubmittedEmail } from './project-proposal-resubmitted.js';
import { OpsRequestEmail, ProjectStatusEmail } from './project-status-email.js';
import { getEmailTemplate, sanitizeSubjectTitle } from './index.js';
import { pluralize, buildSelectionSummary } from './shared.js';

describe('WelcomeEmail', () => {
  it('returns a React element for client role', () => {
    const element = WelcomeEmail({
      firstName: 'Alice',
      role: 'client',
      baseUrl: 'https://app.balo.expert',
    });

    expect(element).toBeDefined();
    expect(element.type).toBeDefined();
  });

  it('returns a React element for expert role', () => {
    const element = WelcomeEmail({
      firstName: 'Bob',
      role: 'expert',
      baseUrl: 'https://app.balo.expert',
    });

    expect(element).toBeDefined();
    expect(element.type).toBeDefined();
  });
});

describe('ApplicationSubmittedEmail', () => {
  it('returns a React element', () => {
    const element = ApplicationSubmittedEmail({
      firstName: 'Carol',
      baseUrl: 'https://app.balo.expert',
    });

    expect(element).toBeDefined();
    expect(element.type).toBeDefined();
  });
});

describe('ExpertApprovedEmail', () => {
  it('returns a React element', () => {
    const element = ExpertApprovedEmail({
      firstName: 'Dave',
      baseUrl: 'https://app.balo.expert',
    });

    expect(element).toBeDefined();
    expect(element.type).toBeDefined();
  });
});

describe('ExpertReferralInvitedEmail', () => {
  it('returns a React element', () => {
    const element = ExpertReferralInvitedEmail({
      inviterName: 'Ada Lovelace',
      applyUrl: 'https://app.balo.expert/expert/apply',
      baseUrl: 'https://app.balo.expert',
    });
    expect(element).toBeDefined();
    expect(element.type).toBeDefined();
  });

  it('renders the inviter name and the apply CTA href, greeting generically (no recipientName)', async () => {
    const html = await render(
      ExpertReferralInvitedEmail({
        inviterName: 'Ada Lovelace',
        applyUrl: 'https://app.balo.expert/expert/apply',
        baseUrl: 'https://app.balo.expert',
      })
    );
    expect(html).toContain('Ada Lovelace');
    expect(html).toContain('https://app.balo.expert/expert/apply');
    expect(html.split('<!-- -->').join('')).toContain('Hi there,');
  });

  it('serves the wordmark and legal links from the app origin, not the CTA url', async () => {
    const applyUrl = 'https://app.balo.expert/expert/apply';
    const html = await render(
      ExpertReferralInvitedEmail({
        inviterName: 'Ada Lovelace',
        applyUrl,
        baseUrl: 'https://app.balo.expert',
      })
    );
    expect(html).toContain('https://app.balo.expert/brand/balo-wordmark.png');
    expect(html).toContain('https://app.balo.expert/legal/privacy');
    expect(html).not.toContain(`${applyUrl}/brand`);
  });
});

describe('ProjectRequestSubmittedEmail', () => {
  it('returns a React element', () => {
    const element = ProjectRequestSubmittedEmail({
      firstName: 'Erin',
      projectTitle: 'Lead routing rebuild',
      baseUrl: 'https://app.balo.expert',
    });

    expect(element).toBeDefined();
    expect(element.type).toBeDefined();
  });

  it('returns a React element with selection counts', () => {
    const element = ProjectRequestSubmittedEmail({
      firstName: 'Erin',
      projectTitle: 'Lead routing rebuild',
      baseUrl: 'https://app.balo.expert',
      tagCount: 3,
      productCount: 2,
      documentCount: 1,
    });

    expect(element).toBeDefined();
    expect(element.type).toBeDefined();
  });

  it('BAL-589: renders the case lead line naming the client company', async () => {
    const html = await render(
      ProjectRequestSubmittedEmail({
        firstName: 'Erin',
        projectTitle: 'CPQ implementation',
        baseUrl: 'https://app.balo.expert',
        sourceCaseTitle: 'Flow interview loop',
        clientName: 'Northwind Industrial',
      })
    );

    expect(html).toContain(
      'Northwind Industrial wants to turn Flow interview loop into a project.'
    );
    expect(html).not.toContain('A client wants to work with you.');
  });

  it('BAL-589: falls back to "A client" when clientName is absent', async () => {
    const html = await render(
      ProjectRequestSubmittedEmail({
        firstName: 'Erin',
        projectTitle: 'CPQ implementation',
        baseUrl: 'https://app.balo.expert',
        sourceCaseTitle: 'Flow interview loop',
      })
    );

    expect(html).toContain('A client wants to turn Flow interview loop into a project.');
  });

  it('BAL-589: getEmailTemplate wires the sourceCase subject and sanitizes it', () => {
    const template = getEmailTemplate('project-request-submitted', {
      title: 'CPQ implementation',
      recipientName: 'Erin',
      company: { name: 'Northwind Industrial' },
      sourceCase: { title: 'Flow interview loop' },
    });

    expect(template.subject).toBe(
      'Northwind Industrial wants to turn "Flow interview loop" into a project'
    );
  });

  it('BAL-589: getEmailTemplate sanitizes a hostile company name or case title in the sourceCase subject', () => {
    const template = getEmailTemplate('project-request-submitted', {
      title: 'CPQ implementation',
      company: { name: 'Acme\r\nBcc: attacker@evil.com' },
      sourceCase: { title: 'Flow\r\ninterview loop' },
    });

    expect(template.subject).not.toMatch(/[\r\n]/);
  });

  it('BAL-589: keeps the original subject and copy when sourceCase is absent', () => {
    const template = getEmailTemplate('project-request-submitted', {
      title: 'CPQ implementation',
    });

    expect(template.subject).toBe('New project request: CPQ implementation');
  });
});

describe('ProjectMatchRequestedEmail', () => {
  it('returns a React element', () => {
    const element = ProjectMatchRequestedEmail({
      projectTitle: 'Lead routing rebuild',
      companyName: 'Acme Inc',
      baseUrl: 'https://app.balo.expert',
    });

    expect(element).toBeDefined();
    expect(element.type).toBeDefined();
  });

  it('returns a React element with counts and default company name', () => {
    const element = ProjectMatchRequestedEmail({
      projectTitle: 'Lead routing rebuild',
      companyName: 'A client',
      baseUrl: 'https://app.balo.expert',
      tagCount: 2,
      productCount: 0,
      documentCount: 4,
    });

    expect(element).toBeDefined();
    expect(element.type).toBeDefined();
  });

  it('links the CTA at the real admin triage board, not the dead route (BAL-582 D3)', async () => {
    const html = await render(
      ProjectMatchRequestedEmail({
        projectTitle: 'Lead routing rebuild',
        companyName: 'Acme Inc',
        baseUrl: 'https://app.balo.expert',
      })
    );

    expect(html).toContain('/projects?lens=admin');
    expect(html).not.toContain('/admin/project-requests');
  });
});

/**
 * ⚠⚠ RENDERED, NOT JUST CONSTRUCTED. The sibling suites assert `element.type` is defined, which
 * a template returning the WRONG BODY still satisfies. These two emails share one layout
 * (`OpsRequestEmail`) and differ only in copy, so "it rendered" is precisely the assertion that
 * cannot tell them apart — and telling Balo "unrouted, needs a match" about a request that
 * already has an expert is the actual failure being guarded.
 */
describe('ProjectRequestSubmittedAdminEmail (direct request → triage)', () => {
  /**
   * ⚠ React splits a static string and an interpolated value into separate text nodes, and the
   * renderer emits `<!-- -->` between them — so the HTML reads `From <!-- -->Northwind`, not
   * `From Northwind`. Strip the markers so assertions can name the copy a human would read.
   * `split/join`, not a regex (SonarCloud S5852).
   */
  const readable = (html: string): string => html.split('<!-- -->').join('');

  const props = {
    projectTitle: 'Marketing Cloud migration',
    companyName: 'Northwind Industrial',
    baseUrl: 'https://app.balo.expert',
    tagCount: 2,
    productCount: 1,
    documentCount: 3,
  };

  it('renders triage copy, the company, and the admin-board CTA', async () => {
    const html = await render(ProjectRequestSubmittedAdminEmail(props));

    expect(html).toContain('New direct request needs triage.');
    expect(html).toContain('Northwind Industrial');
    expect(html).toContain('Marketing Cloud migration');
    expect(html).toContain('Direct request');
    // ⚠ The real board. NOT /admin/project-requests, which does not exist.
    expect(html).toContain('/projects?lens=admin');
  });

  it('⚠ never claims the brief is unrouted — that is the OTHER email', async () => {
    const html = await render(ProjectRequestSubmittedAdminEmail(props));

    expect(html).not.toContain('unrouted');
    expect(html).not.toContain('Needs a match');
  });

  it('omits the selection line when nothing was selected', async () => {
    const withCounts = readable(await render(ProjectRequestSubmittedAdminEmail(props)));
    const without = readable(
      await render(
        ProjectRequestSubmittedAdminEmail({
          projectTitle: 'Marketing Cloud migration',
          companyName: 'Northwind Industrial',
          baseUrl: 'https://app.balo.expert',
        })
      )
    );

    // ⚠ ASSERT THE ABSENCE, which is what the name claims. Checking only what is present
    // passes just as well when the line is still there.
    expect(withCounts).toContain('2 project types');
    expect(without).not.toContain('project types');
    expect(without).not.toContain('documents attached');
    // The card itself still renders.
    expect(without).toContain('From Northwind Industrial');
  });

  it('falls back to a neutral party name and title', async () => {
    // ⚠ `undefined`, NOT the fallback values spelled out. Passing 'A client' / 'a new project'
    // explicitly means the default parameters never execute — the test would pass against a
    // component with no defaults at all.
    const html = readable(
      await render(
        ProjectRequestSubmittedAdminEmail({
          projectTitle: undefined as unknown as string,
          companyName: undefined as unknown as string,
          baseUrl: 'https://app.balo.expert',
        })
      )
    );

    expect(html).toContain('From A client');
    expect(html).toContain('a new project');
  });

  it('⚠ the two ops emails stay distinguishable (shared LAYOUT, not shared COPY)', async () => {
    const direct = await render(ProjectRequestSubmittedAdminEmail(props));
    const match = await render(ProjectMatchRequestedEmail(props));

    expect(direct).not.toEqual(match);
    expect(match).toContain('unrouted');
    expect(direct).not.toContain('unrouted');
  });

  it('is wired into the email registry with a direct-request subject', () => {
    const template = getEmailTemplate('project-request-submitted-admin', {
      title: 'Marketing Cloud migration',
      company: { name: 'Northwind Industrial' },
      tagIds: ['t1', 't2'],
      productIds: ['p1'],
      documentCount: 3,
    });

    expect(template).toBeDefined();
    expect(template!.subject).toBe('New direct request: Marketing Cloud migration');
  });
});

describe('ProjectExploratoryRequestedEmail', () => {
  it('returns a React element', () => {
    const element = ProjectExploratoryRequestedEmail({
      firstName: 'Dana',
      projectTitle: 'CPQ implementation',
      projectRequestId: 'req-1',
      baseUrl: 'https://app.balo.expert',
    });
    expect(element).toBeDefined();
    expect(element.type).toBeDefined();
  });
});

describe('ProjectExpertInvitedEmail', () => {
  it('returns a React element', () => {
    const element = ProjectExpertInvitedEmail({
      firstName: 'Priya',
      projectTitle: 'CPQ implementation',
      projectRequestId: 'req-1',
      baseUrl: 'https://app.balo.expert',
    });
    expect(element).toBeDefined();
    expect(element.type).toBeDefined();
  });
});

describe('ProjectEoiSubmittedEmail', () => {
  it('returns a React element', () => {
    const element = ProjectEoiSubmittedEmail({
      firstName: 'Dana',
      projectTitle: 'CPQ implementation',
      projectRequestId: 'req-1',
      expertName: 'Priya Nair',
      baseUrl: 'https://app.balo.expert',
    });
    expect(element).toBeDefined();
    expect(element.type).toBeDefined();
  });
});

describe('ProjectProposalRequestedEmail', () => {
  it('returns a React element', () => {
    const element = ProjectProposalRequestedEmail({
      firstName: 'Priya',
      projectTitle: 'CPQ implementation',
      projectRequestId: 'req-1',
      baseUrl: 'https://app.balo.expert',
    });
    expect(element).toBeDefined();
    expect(element.type).toBeDefined();
  });
});

describe('ProjectProposalSubmittedEmail', () => {
  it('returns a React element carrying the expert name', () => {
    const element = ProjectProposalSubmittedEmail({
      firstName: 'Dana',
      expertName: 'Priya Nair',
      projectTitle: 'CPQ implementation',
      projectRequestId: 'req-1',
      baseUrl: 'https://app.balo.expert',
    });
    expect(element).toBeDefined();
    expect(element.type).toBeDefined();
  });

  it('renders the expert name, review CTA, and a link to the request', async () => {
    const html = await render(
      ProjectProposalSubmittedEmail({
        firstName: 'Dana',
        expertName: 'Priya Nair',
        projectTitle: 'CPQ implementation',
        projectRequestId: 'req-42',
        baseUrl: 'https://app.balo.expert',
      })
    );
    expect(html).toContain('Priya Nair');
    expect(html).toContain('Review the proposal');
    expect(html).toContain('https://app.balo.expert/projects/req-42');
  });
});

describe('ProjectProposalAcceptedEmail', () => {
  it('returns a React element carrying the client name', () => {
    const element = ProjectProposalAcceptedEmail({
      firstName: 'Priya',
      clientName: 'Dana Whitfield',
      projectTitle: 'CPQ implementation',
      projectRequestId: 'req-1',
      baseUrl: 'https://app.balo.expert',
    });
    expect(element).toBeDefined();
    expect(element.type).toBeDefined();
  });

  it('renders a congratulatory message and a link to the project', async () => {
    const html = await render(
      ProjectProposalAcceptedEmail({
        firstName: 'Priya',
        clientName: 'Dana Whitfield',
        projectTitle: 'CPQ implementation',
        projectRequestId: 'req-42',
        baseUrl: 'https://app.balo.expert',
      })
    );
    expect(html).toContain('Your proposal was accepted');
    expect(html).toContain('Dana Whitfield');
    expect(html).toContain('https://app.balo.expert/projects/req-42');
  });

  it('appends the company on first mention as "Name @ Company" when clientCompany is passed', async () => {
    const html = await render(
      ProjectProposalAcceptedEmail({
        firstName: 'Priya',
        clientName: 'Dana Whitfield',
        clientCompany: 'Acme Corp',
        projectTitle: 'CPQ implementation',
        projectRequestId: 'req-42',
        baseUrl: 'https://app.balo.expert',
      })
    );
    expect(html).toContain('Dana Whitfield @ Acme Corp');
  });
});

describe('ProjectKickoffApprovedExpertEmail', () => {
  it('returns a React element', () => {
    const element = ProjectKickoffApprovedExpertEmail({
      firstName: 'Priya',
      counterpartName: 'Dana Whitfield',
      projectTitle: 'CPQ implementation',
      projectRequestId: 'req-1',
      baseUrl: 'https://app.balo.expert',
    });
    expect(element).toBeDefined();
    expect(element.type).toBeDefined();
  });

  it('renders the deliver message, the client (with company on first mention), and a link', async () => {
    const html = await render(
      ProjectKickoffApprovedExpertEmail({
        firstName: 'Priya',
        counterpartName: 'Dana Whitfield',
        counterpartCompany: 'Acme Corp',
        projectTitle: 'CPQ implementation',
        projectRequestId: 'req-42',
        baseUrl: 'https://app.balo.expert',
      })
    );
    expect(html).toContain('Kickoff approved — time to deliver');
    expect(html).toContain('Dana Whitfield @ Acme Corp');
    expect(html).toContain('https://app.balo.expert/projects/req-42');
  });
});

describe('ProjectKickoffApprovedClientEmail', () => {
  it('returns a React element', () => {
    const element = ProjectKickoffApprovedClientEmail({
      firstName: 'Dana',
      counterpartName: 'Priya Nair',
      projectTitle: 'CPQ implementation',
      projectRequestId: 'req-1',
      baseUrl: 'https://app.balo.expert',
    });
    expect(element).toBeDefined();
    expect(element.type).toBeDefined();
  });

  it('renders the expert-ready message and a link to the project', async () => {
    const html = await render(
      ProjectKickoffApprovedClientEmail({
        firstName: 'Dana',
        counterpartName: 'Priya Nair',
        projectTitle: 'CPQ implementation',
        projectRequestId: 'req-42',
        baseUrl: 'https://app.balo.expert',
      })
    );
    expect(html).toContain('Kickoff approved — Priya Nair is ready');
    expect(html).toContain('https://app.balo.expert/projects/req-42');
  });
});

describe('ProjectChangesRequestedEmail', () => {
  it('returns a React element carrying the client name', () => {
    const element = ProjectChangesRequestedEmail({
      firstName: 'Priya',
      clientName: 'Dana Whitfield',
      section: 'pricing',
      note: 'Could we split milestone 2 into two passes?',
      projectTitle: 'CPQ implementation',
      projectRequestId: 'req-1',
      baseUrl: 'https://app.balo.expert',
    });
    expect(element).toBeDefined();
    expect(element.type).toBeDefined();
  });

  it('renders the client name, the requested section, the revise CTA, and a link to the request', async () => {
    const html = await render(
      ProjectChangesRequestedEmail({
        firstName: 'Priya',
        clientName: 'Dana Whitfield',
        section: 'pricing',
        note: 'Could we split milestone 2 into two passes?',
        projectTitle: 'CPQ implementation',
        projectRequestId: 'req-42',
        baseUrl: 'https://app.balo.expert',
      })
    );
    expect(html).toContain('Dana Whitfield');
    expect(html).toContain('requested changes');
    expect(html).toContain('pricing');
    expect(html).toContain('Revise your proposal');
    expect(html).toContain('https://app.balo.expert/projects/req-42');
  });

  it.each(PROPOSAL_CHANGE_SECTIONS)(
    'names the %s section by its phrase, never the raw value',
    async (section) => {
      const html = await render(
        ProjectChangesRequestedEmail({
          firstName: 'Priya',
          clientName: 'Dana Whitfield',
          section,
          note: 'A note',
          projectTitle: 'CPQ implementation',
          projectRequestId: 'req-42',
          baseUrl: 'https://app.balo.expert',
        })
      );
      expect(html).toContain(
        `asked for a change to ${proposalChangeSectionPhrase(section)} before`
      );
      expect(html).not.toContain('payment_terms');
      expect(html).not.toContain('assumptions_exclusions');
    }
  );

  it('falls back to the whole proposal for an unrecognised section', async () => {
    const html = await render(
      ProjectChangesRequestedEmail({
        firstName: 'Priya',
        clientName: 'Dana Whitfield',
        section: 'something_else',
        note: 'A note',
        projectTitle: 'CPQ implementation',
        projectRequestId: 'req-42',
        baseUrl: 'https://app.balo.expert',
      })
    );
    expect(html).toContain('asked for a change to the proposal before');
  });
});

describe('proposal email callouts', () => {
  it('lists the assumptions in the submitted and resubmitted callouts', async () => {
    const submitted = await render(
      ProjectProposalSubmittedEmail({
        firstName: 'Dana',
        expertName: 'Priya Nair',
        projectTitle: 'CPQ implementation',
        projectRequestId: 'req-1',
        baseUrl: 'https://app.balo.expert',
      })
    );
    const resubmitted = await render(
      ProjectProposalResubmittedEmail({
        firstName: 'Dana',
        expertName: 'Priya Nair',
        projectTitle: 'CPQ implementation',
        projectRequestId: 'req-1',
        version: 2,
        baseUrl: 'https://app.balo.expert',
      })
    );
    expect(submitted).toContain('deliverables, assumptions, exclusions and payment terms');
    expect(resubmitted).toContain('deliverables, assumptions, exclusions and payment terms');
  });

  it('lists the assumptions in the requested callout', async () => {
    const html = await render(
      ProjectProposalRequestedEmail({
        firstName: 'Priya',
        projectTitle: 'CPQ implementation',
        projectRequestId: 'req-1',
        baseUrl: 'https://app.balo.expert',
      })
    );
    expect(html).toContain(
      'deliverables, assumptions, exclusions, terms and your payment schedule'
    );
  });
});

describe('ProjectProposalResubmittedEmail', () => {
  it('returns a React element carrying the expert name', () => {
    const element = ProjectProposalResubmittedEmail({
      firstName: 'Dana',
      expertName: 'Priya Nair',
      version: 2,
      projectTitle: 'CPQ implementation',
      projectRequestId: 'req-1',
      baseUrl: 'https://app.balo.expert',
    });
    expect(element).toBeDefined();
    expect(element.type).toBeDefined();
  });

  it('renders the expert name, the new version, the review CTA, and a link to the request', async () => {
    const html = await render(
      ProjectProposalResubmittedEmail({
        firstName: 'Dana',
        expertName: 'Priya Nair',
        version: 2,
        projectTitle: 'CPQ implementation',
        projectRequestId: 'req-42',
        baseUrl: 'https://app.balo.expert',
      })
    );
    expect(html).toContain('Priya Nair');
    expect(html).toContain('v2');
    expect(html).toContain('Review the proposal');
    expect(html).toContain('https://app.balo.expert/projects/req-42');
  });
});

describe('ProjectProposalNotSelectedEmail', () => {
  it('returns a React element', () => {
    const element = ProjectProposalNotSelectedEmail({
      firstName: 'Priya',
      projectTitle: 'CPQ implementation',
      projectRequestId: 'req-1',
      baseUrl: 'https://app.balo.expert',
    });
    expect(element).toBeDefined();
    expect(element.type).toBeDefined();
  });

  it('renders a gracious message and a link to the project', async () => {
    const html = await render(
      ProjectProposalNotSelectedEmail({
        firstName: 'Priya',
        projectTitle: 'CPQ implementation',
        projectRequestId: 'req-42',
        baseUrl: 'https://app.balo.expert',
      })
    );
    expect(html).toContain('The client chose another proposal');
    expect(html).toContain('https://app.balo.expert/projects/req-42');
  });
});

describe('getEmailTemplate — A2 templates', () => {
  const PROJECT_BASE = {
    title: 'CPQ implementation',
    projectRequestId: 'req-1',
  };

  it.each([
    {
      template: 'project-exploratory-requested',
      data: { ...PROJECT_BASE, recipientName: 'Dana' },
      subject: "Let's scope your project: CPQ implementation",
    },
    {
      template: 'project-expert-invited',
      data: { ...PROJECT_BASE, recipientName: 'Priya' },
      subject: "You're invited: CPQ implementation",
    },
    {
      template: 'project-eoi-submitted',
      data: { ...PROJECT_BASE, recipientName: 'Dana', expertName: 'Priya Nair' },
      subject: 'An expert is interested in CPQ implementation',
    },
    {
      template: 'project-proposal-requested',
      data: { ...PROJECT_BASE, recipientName: 'Priya' },
      subject: 'Proposal requested: CPQ implementation',
    },
    {
      template: 'project-proposal-submitted',
      data: { ...PROJECT_BASE, recipientName: 'Dana', expertName: 'Priya Nair' },
      subject: 'Priya Nair sent your proposal: CPQ implementation',
    },
    {
      template: 'project-proposal-accepted',
      data: { ...PROJECT_BASE, recipientName: 'Priya', clientName: 'Dana Whitfield' },
      subject: 'Your proposal was accepted: CPQ implementation',
    },
    {
      template: 'project-kickoff-approved-expert',
      data: {
        ...PROJECT_BASE,
        recipientName: 'Priya',
        clientName: 'Dana Whitfield',
        clientCompanyName: 'Acme Corp',
      },
      subject: 'Kickoff approved — time to deliver: CPQ implementation',
    },
    {
      template: 'project-kickoff-approved-client',
      data: { ...PROJECT_BASE, recipientName: 'Dana', expertName: 'Priya Nair' },
      subject: 'Kickoff approved — Priya Nair is ready: CPQ implementation',
    },
    {
      template: 'project-proposal-not-selected',
      data: { ...PROJECT_BASE, recipientName: 'Priya' },
      subject: 'An update on your proposal: CPQ implementation',
    },
  ])('resolves $template with its subject', ({ template, data, subject: expected }) => {
    const { component, subject } = getEmailTemplate(template, data);
    expect(component).toBeDefined();
    expect(subject).toBe(expected);
  });

  it('falls back to default names when project-proposal-submitted payload is sparse', () => {
    const { subject } = getEmailTemplate('project-proposal-submitted', {});
    expect(subject).toBe('Your expert sent your proposal: a project');
  });

  it('resolves project-billing-reminder-owner with a complete-billing subject + CTA (BAL-324)', async () => {
    const { component, subject } = getEmailTemplate('project-billing-reminder-owner', {
      title: 'CPQ implementation',
      projectRequestId: 'req-1',
      companyName: 'Acme Corp',
      recipientName: 'Dana',
    });
    const html = await render(component);
    expect(subject).toBe('Complete your billing details to start CPQ implementation');
    // Owner variant carries the action button pointing at the request.
    expect(html).toContain('Complete billing details');
    expect(html).toContain('/projects/req-1');
    expect(html).toContain('Acme Corp');
  });

  it('resolves project-billing-reminder-creator as a no-CTA FYI (BAL-324)', async () => {
    const { component, subject } = getEmailTemplate('project-billing-reminder-creator', {
      title: 'CPQ implementation',
      projectRequestId: 'req-1',
      companyName: 'Acme Corp',
      recipientName: 'Sam',
    });
    const html = await render(component);
    expect(subject).toBe('Billing details are still needed to start CPQ implementation');
    // FYI variant has NO action button and no request link.
    expect(html).not.toContain('Complete billing details');
    expect(html).not.toContain('/projects/req-1');
    expect(html).toContain('Acme Corp');
  });

  it('resolves project-request-closed-expert with a party-named subject (BAL-540)', async () => {
    const { component, subject } = getEmailTemplate('project-request-closed-expert', {
      title: 'CPQ implementation',
      projectRequestId: 'req-1',
      clientCompanyName: 'Acme Corp',
      recipientName: 'Priya',
    });
    const html = await render(component);
    expect(subject).toBe("Acme Corp isn't proceeding: CPQ implementation");
    expect(html).toContain('Acme Corp');
    expect(html).not.toContain('undefined');
  });

  it('resolves project-request-closed-client with the reason CATEGORY, never a note (BAL-540)', async () => {
    const { component, subject } = getEmailTemplate('project-request-closed-client', {
      title: 'CPQ implementation',
      projectRequestId: 'req-1',
      reason: 'unfilled',
      recipientName: 'Dana',
      // A staff-only note must never leak into the rendered email even if present in `data`.
      closeNote: 'internal staff note — never render this',
    });
    const html = await render(component);
    expect(subject).toBe("We've closed your request: CPQ implementation");
    expect(html).toContain('no expert was available in time');
    expect(html).not.toContain('internal staff note');
  });

  it('resolves expert-application-declined with the reason CATEGORY, never a note (BAL-549)', async () => {
    const { component, subject } = getEmailTemplate('expert-application-declined', {
      recipientName: 'Priya',
      reason: 'credentials_unverified',
      // A staff-only note must never leak into the rendered email even if present in `data`.
      declineNote: 'internal staff note — never render this',
    });
    const html = await render(component);
    expect(subject).toBe('An update on your Balo expert application');
    expect(html).toContain('could not verify the certifications listed');
    expect(html).not.toContain('internal staff note');
    expect(html).not.toContain('undefined');
  });

  it('falls back to not_a_fit for an unknown expert-application-declined reason rather than rendering undefined', async () => {
    const { component } = getEmailTemplate('expert-application-declined', {
      recipientName: 'Priya',
      reason: 'not-a-real-reason',
    });
    const html = await render(component);
    expect(html).toContain('the skills on offer are not ones our clients are asking for right now');
    expect(html).not.toContain('undefined');
  });

  it('resolves expert-application-edited with the changed sections, in canonical order (BAL-593)', async () => {
    const { component, subject } = getEmailTemplate('expert-application-edited', {
      recipientName: 'Priya',
      // Out of EXPERT_APPLICATION_EDIT_SECTIONS display order on the wire — the resolved
      // markup must still render them ratings, products, certifications, experience.
      sections: ['experience', 'ratings'],
    });
    const html = await render(component);
    expect(subject).toBe('Balo updated your expert profile');
    expect(html).toContain('Skill ratings');
    expect(html).toContain('Experience');
    expect(html).not.toContain('Products');
    expect(html).not.toContain('Certifications');
    // Canonical order, NOT wire order: "Skill ratings" (ratings) renders before "Experience"
    // (experience) even though the payload listed `experience` first.
    expect(html.indexOf('Skill ratings')).toBeLessThan(html.indexOf('Experience'));
    expect(html).not.toContain('undefined');
  });

  it('drops an unknown expert-application-edited section rather than rendering it', async () => {
    const { component } = getEmailTemplate('expert-application-edited', {
      recipientName: 'Priya',
      sections: ['ratings', 'not-a-real-section'],
    });
    const html = await render(component);
    expect(html).toContain('Skill ratings');
    expect(html).not.toContain('not-a-real-section');
    expect(html).not.toContain('undefined');
  });

  it('falls back to no section rows for a non-array expert-application-edited sections value', async () => {
    const { component } = getEmailTemplate('expert-application-edited', {
      recipientName: 'Priya',
      sections: 'ratings',
    });
    const html = await render(component);
    expect(html).not.toContain('Skill ratings');
    expect(html).not.toContain('undefined');
  });

  it('resolves project-track-declined with the invited-stage withdrawal copy (BAL-540)', async () => {
    const { component, subject } = getEmailTemplate('project-track-declined', {
      title: 'CPQ implementation',
      projectRequestId: 'req-1',
      clientCompanyName: 'Acme Corp',
      stage: 'invited',
      recipientName: 'Priya',
    });
    const html = await render(component);
    expect(subject).toBe('Acme Corp withdrew an invitation: CPQ implementation');
    expect(html).toContain('withdrew your invitation');
    expect(html).toContain('Nothing was shared with you beyond the brief');
    // The hero and the body must be DIFFERENT sentences — they were once the same string,
    // which rendered the paragraph twice.
    expect(html.split('withdrew your invitation').length - 1).toBe(1);
  });

  it('resolves project-track-declined with the not-proceeding copy for a later stage (BAL-540)', async () => {
    const { component, subject } = getEmailTemplate('project-track-declined', {
      title: 'CPQ implementation',
      projectRequestId: 'req-1',
      clientCompanyName: 'Acme Corp',
      stage: 'proposal_submitted',
      recipientName: 'Priya',
    });
    const html = await render(component);
    expect(subject).toBe("Acme Corp isn't proceeding with you: CPQ implementation");
    expect(html).toContain('decided not to proceed');
    expect(html).toContain('stay exactly as they were');
    expect(html.split('decided not to proceed').length - 1).toBe(1);
  });

  it('resolves project-track-passed-admin naming the expert, client and title (BAL-604)', async () => {
    const { component, subject } = getEmailTemplate('project-track-passed-admin', {
      title: 'CPQ implementation',
      projectRequestId: 'req-1',
      clientCompanyName: 'Acme Corp',
      expertName: 'Priya Nair',
      fromStatus: 'proposal_requested',
      recipientName: 'Sam',
    });
    const html = await render(component);
    expect(subject).toBe('Priya Nair passed on: CPQ implementation');
    expect(html).toContain(
      'Priya Nair passed on CPQ implementation for Acme Corp after a proposal was requested.'
    );
    expect(html).toContain('Balo can invite someone else');
    expect(html).toContain('/projects/req-1');
    expect(html).not.toContain('undefined');
  });

  it.each([
    [true, 'Priya Nair passed on CPQ implementation for Acme Corp on a direct request.'],
    [false, 'Priya Nair passed on CPQ implementation for Acme Corp after expressing interest.'],
  ])(
    'project-track-passed-admin with onDirectLeg %s names the right clause (BAL-604)',
    async (onDirectLeg, sentence) => {
      const { component } = getEmailTemplate('project-track-passed-admin', {
        title: 'CPQ implementation',
        projectRequestId: 'req-1',
        clientCompanyName: 'Acme Corp',
        expertName: 'Priya Nair',
        fromStatus: 'eoi_submitted',
        onDirectLeg,
        recipientName: 'Sam',
      });
      expect(await render(component)).toContain(sentence);
    }
  );

  it('resolves project-track-passed-client with the no-longer-available copy (BAL-604)', async () => {
    const { component, subject } = getEmailTemplate('project-track-passed-client', {
      title: 'CPQ implementation',
      projectRequestId: 'req-1',
      expertName: 'Priya Nair',
      recipientName: 'Dana',
    });
    const html = await render(component);
    expect(subject).toBe('Priya Nair is no longer available: CPQ implementation');
    expect(html).toContain('Priya Nair is no longer available for this project.');
    expect(html).toContain('Balo is looking for other experts');
    expect(html).not.toContain('undefined');
  });

  it('falls back to neutral names for sparse project-track-passed payloads (BAL-604)', async () => {
    for (const name of ['project-track-passed-admin', 'project-track-passed-client']) {
      const { component, subject } = getEmailTemplate(name, {});
      const html = await render(component);
      expect(subject).toContain('An expert');
      expect(html).not.toContain('undefined');
    }
  });

  it('resolves expert-referral-invited with an inviter-named subject (BAL-325)', () => {
    const { component, subject } = getEmailTemplate('expert-referral-invited', {
      inviterName: 'Ada Lovelace',
    });
    expect(component).toBeDefined();
    expect(subject).toBe('Ada Lovelace invited you to join Balo as an expert');
  });

  it('falls back to a neutral inviter name when expert-referral-invited payload is sparse', () => {
    const { subject } = getEmailTemplate('expert-referral-invited', {});
    expect(subject).toBe('A colleague invited you to join Balo as an expert');
  });

  it('sanitizes a hostile inviterName in the expert-referral-invited subject', () => {
    const { subject } = getEmailTemplate('expert-referral-invited', {
      inviterName: 'Ada\r\nBcc: attacker@evil.com',
    });
    expect(subject).not.toMatch(/[\r\n]/);
  });

  it('throws on an unknown template name', () => {
    expect(() => getEmailTemplate('does-not-exist', {})).toThrow(/Unknown email template/);
  });
});

describe('sanitizeSubjectTitle', () => {
  it('replaces CR/LF and other control characters with spaces', () => {
    expect(sanitizeSubjectTitle('CPQ\r\nBcc: attacker@evil.com')).toBe(
      'CPQ  Bcc: attacker@evil.com'
    );
    expect(sanitizeSubjectTitle('tab\there\u0000null')).toBe('tab here null');
  });

  it('trims and caps at 160 characters', () => {
    expect(sanitizeSubjectTitle('  padded  ')).toBe('padded');
    expect(sanitizeSubjectTitle('a'.repeat(500))).toHaveLength(160);
  });

  it('leaves a normal title untouched', () => {
    expect(sanitizeSubjectTitle('CPQ implementation')).toBe('CPQ implementation');
  });

  it('is applied to every user-authored title subject (header-injection guard)', () => {
    const hostile = 'CPQ\r\nBcc: attacker@evil.com';
    const templateNames = [
      'project-request-submitted',
      'project-match-requested',
      'project-exploratory-requested',
      'project-expert-invited',
      'project-eoi-submitted',
      'project-proposal-requested',
      'project-proposal-submitted',
      'project-proposal-submitted-admin',
      'project-proposal-accepted',
      'project-kickoff-approved-expert',
      'project-kickoff-approved-client',
      'project-proposal-not-selected',
      'project-billing-reminder-owner',
      'project-billing-reminder-creator',
      'project-request-closed-expert',
      'project-request-closed-client',
      'project-track-declined',
      'project-track-passed-admin',
      'project-track-passed-client',
      'party-member-invited',
    ];
    for (const name of templateNames) {
      const { subject } = getEmailTemplate(name, {
        title: hostile,
        projectRequestId: 'req-1',
        recipientName: 'Dana',
        expertName: 'Priya Nair',
        clientName: 'Dana Whitfield',
        clientCompanyName: 'Acme Inc',
        companyName: 'Acme Inc',
        company: { name: 'Acme Inc' },
        reason: 'unfilled',
        stage: 'proposal_submitted',
        partyName: hostile,
        inviterName: hostile,
      });
      expect(subject).not.toMatch(/[\r\n]/);
    }
  });
});

describe('pluralize', () => {
  it('uses the singular form for a count of 1', () => {
    expect(pluralize(1, 'document')).toBe('1 document');
  });

  it('uses the plural form for counts other than 1', () => {
    expect(pluralize(0, 'document')).toBe('0 documents');
    expect(pluralize(3, 'product')).toBe('3 products');
  });
});

describe('buildSelectionSummary', () => {
  it('joins non-zero parts with a middot', () => {
    expect(buildSelectionSummary({ tagCount: 3, productCount: 2, documentCount: 1 })).toBe(
      '3 project types · 2 products · 1 document attached'
    );
  });

  it('omits zero-count parts', () => {
    expect(buildSelectionSummary({ tagCount: 1, productCount: 0, documentCount: 0 })).toBe(
      '1 project type'
    );
  });

  it('returns an empty string when everything is zero', () => {
    expect(buildSelectionSummary({ tagCount: 0, productCount: 0, documentCount: 0 })).toBe('');
  });
});

describe('ProjectStatusEmail', () => {
  const props = {
    previewText: 'Preview',
    baseUrl: 'https://app.balo.expert',
    projectRequestId: 'req-9',
    firstName: 'Dana',
    heroHeading: 'A request is waiting',
    heroSubtext: 'Take a look when you can.',
    bodyText: 'Northwind sent a brief.',
    summaryLabel: 'Project',
    projectTitle: 'CRM rollout',
    calloutText: 'You can accept or decline.',
    ctaLabel: 'Open the request',
    supportPrefix: 'Questions about this request?',
  };

  it('renders the heading, subtext, summary row and CTA with no pill', async () => {
    const html = await render(ProjectStatusEmail(props));

    expect(html).toContain('A request is waiting');
    expect(html).toContain('Take a look when you can.');
    expect(html).toContain('Project');
    expect(html).toContain('CRM rollout');
    expect(html).toContain('What happens next');
    expect(html).toContain('Open the request');
    expect(html).toContain('https://app.balo.expert/projects/req-9');
    expect(html).not.toContain('linear-gradient');
  });
});

describe('OpsRequestEmail', () => {
  const props = {
    previewText: 'Preview',
    baseUrl: 'https://app.balo.expert',
    heroHeading: 'Needs triage',
    heroSubtext: 'A direct request came in.',
    bodyText: 'Please review.',
    cardLabel: 'Project',
    projectTitle: 'CRM rollout',
    companyName: 'Acme',
    summary: '2 project types',
    calloutHeading: 'Next step',
    calloutText: 'Open the board.',
    ctaLabel: 'Open triage board',
    ctaHref: 'https://app.balo.expert/projects?lens=admin',
    supportPrefix: 'Questions?',
  };
  const readable = (html: string): string => html.split('<!-- -->').join('');

  it('shows the company and the summary line under the project title', async () => {
    const html = readable(await render(OpsRequestEmail(props)));

    expect(html).toContain('Hi team,');
    expect(html).toContain('From Acme');
    expect(html).toContain('2 project types');
    expect(html).toContain('Open triage board');
  });

  it('leaves out the summary line when it is empty', async () => {
    const html = readable(await render(OpsRequestEmail({ ...props, summary: '' })));

    expect(html).toContain('From Acme');
    expect(html).not.toContain('2 project types');
  });
});

describe('onboarding and request emails carry no status pill', () => {
  const baseUrl = 'https://app.balo.expert';
  const readable = (html: string): string => html.split('<!-- -->').join('');

  it.each([
    ['Under Review', () => ApplicationSubmittedEmail({ firstName: 'Carol', baseUrl })],
    ['Approved', () => ExpertApprovedEmail({ firstName: 'Dave', baseUrl })],
    [
      "You're invited",
      () => ExpertReferralInvitedEmail({ inviterName: 'Ada Lovelace', applyUrl: baseUrl, baseUrl }),
    ],
    [
      'New Request',
      () => ProjectRequestSubmittedEmail({ firstName: 'Bob', projectTitle: 'CPQ', baseUrl }),
    ],
  ])('leaves out the "%s" pill and the button arrow', async (pill, build) => {
    const html = readable(await render(build()));

    expect(html).not.toContain(pill);
    expect(html).not.toContain('→');
  });
});
