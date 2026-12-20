import { describe, it, expect, vi } from 'vitest';
import userEvent from '@testing-library/user-event';
import { render, screen } from '@/test/utils';
import { axe } from '@/test/axe';
import type { ClientSetupDomainCheck } from '@/lib/client-setup/classify-domain';
import { DomainCheckCallout } from './domain-check-callout';

function renderCallout(check: ClientSetupDomainCheck, company = 'Northwind', first = 'Dana') {
  return render(
    <DomainCheckCallout check={check} companyName={company} contactFirstName={first} />
  );
}

describe('DomainCheckCallout', () => {
  it('new: success tone, names the company and contact', () => {
    renderCallout({ state: 'new', domain: 'northwind.com' });
    expect(screen.getByText('No company on Balo uses northwind.com')).toBeInTheDocument();
    expect(screen.getByText(/We'll set up Northwind with Dana as its contact/)).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveAttribute('data-tone', 'success');
  });

  it('new: falls back to neutral wording before the names are typed', () => {
    renderCallout({ state: 'new', domain: 'northwind.com' }, '  ', '');
    expect(
      screen.getByText(/set up their company with the contact as its contact/)
    ).toBeInTheDocument();
  });

  it('unclaimed: info tone, formats the set-up date and names the earlier contact', () => {
    renderCallout({
      state: 'unclaimed',
      domain: 'northwind.com',
      companyId: 'c1',
      companyName: 'Northwind Industrial',
      countryCode: null,
      contact: { name: 'Sam Lee', setUpOnIso: '2026-11-03T10:00:00.000Z' },
    });
    expect(
      screen.getByText('Northwind Industrial is set up, but nobody has signed in yet')
    ).toBeInTheDocument();
    expect(
      screen.getByText(/Balo set it up on 3 November for a proposal to Sam Lee/)
    ).toBeInTheDocument();
    expect(screen.getByText(/Dana can act on this proposal once they sign in/)).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveAttribute('data-tone', 'info');
  });

  it('unclaimed with no contact: drops the "for a proposal to" clause', () => {
    renderCallout({
      state: 'unclaimed',
      domain: 'northwind.com',
      companyId: 'c1',
      companyName: 'Northwind Industrial',
      countryCode: null,
      contact: null,
    });
    expect(screen.getByText(/Balo set it up earlier\./)).toBeInTheDocument();
    expect(screen.queryByText(/for a proposal to/)).not.toBeInTheDocument();
  });

  it('on_balo company: alert with the people count and the Lookup link', () => {
    renderCallout({
      state: 'on_balo',
      domain: 'northwind.com',
      partyType: 'company',
      partyName: 'Northwind',
      memberCount: 2,
      lookupHref: '/admin/lookup?q=Northwind',
    });
    expect(screen.getByRole('alert')).toBeInTheDocument();
    expect(screen.getByText('Northwind is already on Balo')).toBeInTheDocument();
    expect(screen.getByText(/2 people with northwind.com addresses use it/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Open Northwind in Lookup' })).toHaveAttribute(
      'href',
      '/admin/lookup?q=Northwind'
    );
  });

  it('on_balo company with one member uses the singular', () => {
    renderCallout({
      state: 'on_balo',
      domain: 'northwind.com',
      partyType: 'company',
      partyName: 'Northwind',
      memberCount: 1,
      lookupHref: '/admin/lookup?q=Northwind',
    });
    expect(screen.getByText(/1 person with northwind.com addresses uses it/)).toBeInTheDocument();
  });

  it('on_balo company with a zero count omits the people line', () => {
    renderCallout({
      state: 'on_balo',
      domain: 'northwind.com',
      partyType: 'company',
      partyName: 'Northwind',
      memberCount: 0,
      lookupHref: '/admin/lookup?q=Northwind',
    });
    expect(screen.queryByText(/addresses use it/)).not.toBeInTheDocument();
    expect(screen.getByText(/raises its own requests/)).toBeInTheDocument();
  });

  it('on_balo agency: names the agency and says the domain cannot be used', () => {
    renderCallout({
      state: 'on_balo',
      domain: 'cloudpeak.io',
      partyType: 'agency',
      partyName: 'CloudPeak',
      memberCount: 4,
      lookupHref: '/admin/lookup?q=CloudPeak',
    });
    expect(
      screen.getByText(
        "CloudPeak is an agency on Balo — this domain can't be used for a client company. Use the contact's company address."
      )
    ).toBeInTheDocument();
    expect(screen.getByRole('alert')).toBeInTheDocument();
  });

  it('personal: warning tone and the domain in the copy', () => {
    renderCallout({ state: 'personal', domain: 'gmail.com' });
    expect(screen.getByText("That's a personal address")).toBeInTheDocument();
    expect(screen.getByText(/signs in with gmail.com/)).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveAttribute('data-tone', 'warning');
  });

  it('has no accessibility violations', async () => {
    const { container } = renderCallout({
      state: 'on_balo',
      domain: 'northwind.com',
      partyType: 'company',
      partyName: 'Northwind',
      memberCount: 2,
      lookupHref: '/admin/lookup?q=Northwind',
    });
    expect(await axe(container)).toHaveNoViolations();
  });

  it('unclaimed with no contact and no typed first name starts its sentence capitalised', () => {
    renderCallout(
      {
        state: 'unclaimed',
        domain: 'northwind.com',
        companyId: 'c1',
        companyName: 'Northwind Industrial',
        countryCode: null,
        contact: null,
      },
      'Northwind',
      ''
    );
    expect(
      screen.getByText(/This request joins it\. The contact can act on this proposal/)
    ).toBeInTheDocument();
    expect(screen.queryByText(/joins it\. the contact/)).not.toBeInTheDocument();
  });

  it('offers "Check again" only when a handler is given, and calls it', async () => {
    const onCheckAgain = vi.fn();
    const user = userEvent.setup();
    const { rerender } = render(
      <DomainCheckCallout
        check={{ state: 'new', domain: 'northwind.com' }}
        companyName="Northwind"
        contactFirstName="Dana"
      />
    );
    expect(screen.queryByRole('button', { name: 'Check again' })).not.toBeInTheDocument();

    rerender(
      <DomainCheckCallout
        check={{ state: 'new', domain: 'northwind.com' }}
        companyName="Northwind"
        contactFirstName="Dana"
        onCheckAgain={onCheckAgain}
      />
    );
    await user.click(screen.getByRole('button', { name: 'Check again' }));
    expect(onCheckAgain).toHaveBeenCalledTimes(1);
  });
});
