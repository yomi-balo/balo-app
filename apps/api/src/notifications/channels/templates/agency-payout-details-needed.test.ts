import { describe, it, expect } from 'vitest';
import { render } from '@react-email/render';
import { AgencyPayoutDetailsNeededEmail } from './agency-payout-details-needed.js';
import { getEmailTemplate } from './index.js';
import { getInAppTemplate } from './in-app-templates.js';

const BASE = 'https://app.balo.expert';

function clean(html: string): string {
  return html
    .replaceAll('<!-- -->', '')
    .replaceAll('&amp;', '&')
    .replaceAll('&#x27;', "'")
    .replaceAll('&#39;', "'");
}

describe('AgencyPayoutDetailsNeededEmail component (BAL-688)', () => {
  it('names the approved expert with their agency, explains why the agency acts, and links to Payouts', async () => {
    const html = clean(
      await render(
        AgencyPayoutDetailsNeededEmail({
          firstName: 'Priya',
          memberName: 'Dana Okoro',
          memberLabel: 'Dana Okoro @ CloudPeak',
          agencyName: 'CloudPeak',
          payoutsUrl: `${BASE}/expert/settings?tab=payouts`,
          baseUrl: BASE,
        })
      )
    );
    expect(html).toContain('Hi Priya,');
    expect(html).toContain('Dana Okoro is approved');
    expect(html).toContain('Good news: Dana Okoro @ CloudPeak was approved as an expert on Balo.');
    expect(html).toContain(
      "Balo pays CloudPeak for all work its experts deliver, so Dana Okoro can appear in search once CloudPeak's payout details are added. It only takes a few minutes."
    );
    expect(html).not.toContain('own expert application');
    expect(html).toContain('Add payout details');
    expect(html).toContain('/expert/settings?tab=payouts');
  });
});

describe('AgencyPayoutDetailsNeededEmail possessive (BAL-699)', () => {
  it('uses a bare apostrophe for an agency name ending in "s", in the preview and the body', async () => {
    const html = clean(
      await render(
        AgencyPayoutDetailsNeededEmail({
          firstName: 'Priya',
          memberName: 'Dana Okoro',
          memberLabel: 'Dana Okoro @ Cloudline Partners',
          agencyName: 'Cloudline Partners',
          payoutsUrl: `${BASE}/expert/settings?tab=payouts`,
          baseUrl: BASE,
        })
      )
    );
    expect(html).toContain("Dana Okoro is approved — add Cloudline Partners' payout details");
    expect(html).toContain("once Cloudline Partners' payout details are added");
    expect(html).not.toContain("Partners's");
  });
});

describe('getEmailTemplate — agency-payout-details-needed (BAL-688)', () => {
  it('renders the subject, both lines and the Payouts CTA from the hydrated data', async () => {
    const out = getEmailTemplate('agency-payout-details-needed', {
      recipientName: 'Priya',
      memberName: 'Dana Okoro',
      payeeAgencyName: 'CloudPeak',
    });
    expect(out.subject).toBe("Dana Okoro is approved — add CloudPeak's payout details");
    const html = clean(await render(out.component));
    expect(html).toContain('Hi Priya,');
    expect(html).toContain('Dana Okoro @ CloudPeak was approved');
    expect(html).toContain('/expert/settings?tab=payouts');
  });

  it('uses a bare apostrophe in the subject for an agency name ending in "s"', () => {
    const out = getEmailTemplate('agency-payout-details-needed', {
      memberName: 'Dana Okoro',
      payeeAgencyName: 'Cloudline Partners',
    });
    expect(out.subject).toBe("Dana Okoro is approved — add Cloudline Partners' payout details");
  });

  it('falls back to "A new expert" and "your agency" when the names are missing', async () => {
    const out = getEmailTemplate('agency-payout-details-needed', {});
    expect(out.subject).toBe("A new expert is approved — add your agency's payout details");
    const html = clean(await render(out.component));
    expect(html).toContain('Hi there,');
    expect(html).toContain('A new expert is approved');
  });
});

describe('getInAppTemplate — agency-payout-details-needed (BAL-688)', () => {
  it('names the approved expert and the agency, and deep-links to the Payouts tab', () => {
    const out = getInAppTemplate('agency-payout-details-needed', {
      memberName: 'Dana Okoro',
      payeeAgencyName: 'CloudPeak',
    });
    expect(out.title).toBe('Payout details needed');
    expect(out.body).toBe(
      "Dana Okoro was approved. Add CloudPeak's payout details so they can appear in search."
    );
    expect(out.body).not.toContain('own expert application');
    expect(out.actionUrl).toBe('/expert/settings?tab=payouts');
  });

  it('falls back to "A new expert" and "your agency" when the names are missing', () => {
    const out = getInAppTemplate('agency-payout-details-needed', {});
    expect(out.body).toBe(
      "A new expert was approved. Add your agency's payout details so they can appear in search."
    );
  });

  it('uses a bare apostrophe for an agency name ending in "s"', () => {
    const out = getInAppTemplate('agency-payout-details-needed', {
      memberName: 'Dana Okoro',
      payeeAgencyName: 'Cloudline Partners',
    });
    expect(out.body).toBe(
      "Dana Okoro was approved. Add Cloudline Partners' payout details so they can appear in search."
    );
  });
});
