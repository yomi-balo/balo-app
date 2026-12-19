import { describe, it, expect, vi, beforeEach, beforeAll } from 'vitest';
import { render, screen, waitFor } from '@/test/utils';
import userEvent from '@testing-library/user-event';

const { mockSetRouting } = vi.hoisted(() => ({ mockSetRouting: vi.fn() }));

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('@sentry/nextjs', () => ({ captureException: vi.fn() }));
vi.mock('../_actions/set-billing-routing', () => ({
  setBillingRoutingAction: (...a: unknown[]) => mockSetRouting(...a),
}));

import { RoutingSection } from './routing-section';
import { AU_ENTITY, IE_ENTITY, ROUTING, makeControl } from './tax-config-fixtures';

beforeAll(() => {
  Element.prototype.hasPointerCapture ??= () => false;
  Element.prototype.setPointerCapture ??= () => undefined;
  Element.prototype.releasePointerCapture ??= () => undefined;
  Element.prototype.scrollIntoView ??= () => undefined;
});

beforeEach(() => vi.clearAllMocks());

const ACTIVE_IE = { ...IE_ENTITY, status: 'active' as const, activationBlockers: [] as never[] };

describe('RoutingSection', () => {
  it('lists the four regions with their copy', () => {
    render(
      <RoutingSection
        routing={ROUTING}
        entities={[AU_ENTITY, IE_ENTITY]}
        canManage
        control={makeControl()}
      />
    );
    for (const label of ['Australia', 'European Union', 'Rest of Europe', 'Rest of the world']) {
      expect(screen.getByText(label)).toBeInTheDocument();
    }
    expect(screen.getByText('All 27 EU countries, including Ireland')).toBeInTheDocument();
  });

  it('locks Australia with a badge naming the company, and gives it no select', () => {
    render(
      <RoutingSection
        routing={ROUTING}
        entities={[AU_ENTITY, IE_ENTITY]}
        canManage
        control={makeControl()}
      />
    );
    expect(screen.getByText('Balo AU', { selector: '[data-slot="badge"]' })).toBeInTheDocument();
    expect(screen.queryByRole('combobox', { name: /australia/i })).not.toBeInTheDocument();
    expect(screen.getAllByRole('combobox')).toHaveLength(3);
  });

  it('disables the IE option, labelled "(off)", while IE is inactive', async () => {
    render(
      <RoutingSection
        routing={ROUTING}
        entities={[AU_ENTITY, IE_ENTITY]}
        canManage
        control={makeControl()}
      />
    );
    await userEvent.click(
      screen.getByRole('combobox', { name: 'Billing company for European Union' })
    );
    const option = await screen.findByRole('option', { name: 'Balo IE (off)' });
    expect(option).toHaveAttribute('aria-disabled', 'true');
    expect(screen.getByText('Switch on Balo IE to point a region to it.')).toBeInTheDocument();
  });

  it('hides the fine print once every company is on', () => {
    render(
      <RoutingSection
        routing={ROUTING}
        entities={[AU_ENTITY, ACTIVE_IE]}
        canManage
        control={makeControl()}
      />
    );
    expect(screen.queryByText(/to point a region to it/i)).not.toBeInTheDocument();
  });

  it('opens the route panel through control when a different company is picked', async () => {
    const control = makeControl();
    render(
      <RoutingSection
        routing={ROUTING}
        entities={[AU_ENTITY, ACTIVE_IE]}
        canManage
        control={control}
      />
    );
    await userEvent.click(
      screen.getByRole('combobox', { name: 'Billing company for European Union' })
    );
    await userEvent.click(await screen.findByRole('option', { name: 'Balo IE' }));
    expect(control.select).toHaveBeenCalledWith('route', 'EU', 'IE');
  });

  it('closes the panel when the current company is picked again', async () => {
    const control = makeControl({ kind: 'route', id: 'EU', to: 'IE' });
    render(
      <RoutingSection
        routing={ROUTING}
        entities={[AU_ENTITY, ACTIVE_IE]}
        canManage
        control={control}
      />
    );
    await userEvent.click(
      screen.getByRole('combobox', { name: 'Billing company for European Union' })
    );
    await userEvent.click(await screen.findByRole('option', { name: 'Balo AU' }));
    expect(control.close).toHaveBeenCalled();
  });

  it('disables every select for a read-only viewer', () => {
    render(
      <RoutingSection
        routing={ROUTING}
        entities={[AU_ENTITY, ACTIVE_IE]}
        canManage={false}
        control={makeControl()}
      />
    );
    for (const select of screen.getAllByRole('combobox')) {
      expect(select).toBeDisabled();
    }
  });

  it('shows the pending company and the route panel, then submits the change', async () => {
    mockSetRouting.mockResolvedValue({
      success: true,
      message: 'European Union is now billed by Balo IE.',
    });
    const control = makeControl({ kind: 'route', id: 'EU', to: 'IE' });
    render(
      <RoutingSection
        routing={ROUTING}
        entities={[AU_ENTITY, ACTIVE_IE]}
        canManage
        control={control}
      />
    );

    expect(
      screen.getByRole('combobox', { name: 'Billing company for European Union' })
    ).toHaveTextContent('Balo IE');
    expect(
      screen.getByRole('group', { name: 'European Union: Balo AU → Balo IE' })
    ).toBeInTheDocument();
    expect(screen.getByText('Stays as it is')).toBeInTheDocument();

    await userEvent.type(screen.getByLabelText('Reason'), 'Irish entity live');
    await userEvent.click(screen.getByRole('button', { name: 'Change billing company' }));

    await waitFor(() =>
      expect(control.done).toHaveBeenCalledWith('European Union is now billed by Balo IE.')
    );
    expect(mockSetRouting).toHaveBeenCalledWith({
      region: 'EU',
      billingEntityCode: 'IE',
      reason: 'Irish entity live',
    });
  });

  it('shows a region with no routing row as "Not set"', () => {
    render(
      <RoutingSection
        routing={ROUTING.filter((row) => row.region !== 'ROW')}
        entities={[AU_ENTITY, ACTIVE_IE]}
        canManage
        control={makeControl()}
      />
    );
    const select = screen.getByRole('combobox', { name: 'Billing company for Rest of the world' });
    expect(select).toHaveTextContent('Not set');
    const held = screen.getByText(/Invoices for these clients will be held/);
    expect(held).toBeInTheDocument();
    expect(select).toHaveAttribute('aria-describedby', held.id);
  });

  it('says nothing about held invoices while every region has a route', () => {
    render(
      <RoutingSection
        routing={ROUTING}
        entities={[AU_ENTITY, ACTIVE_IE]}
        canManage
        control={makeControl()}
      />
    );
    expect(screen.queryByText(/will be held/)).not.toBeInTheDocument();
  });

  it('does not claim Balo AU for a locked region that has no route row', () => {
    render(
      <RoutingSection
        routing={ROUTING.filter((row) => row.region !== 'AU')}
        entities={[AU_ENTITY, ACTIVE_IE]}
        canManage
        control={makeControl()}
      />
    );
    expect(screen.getByText('Not set', { selector: '[data-slot="badge"]' })).toBeInTheDocument();
    expect(screen.getByText(/Invoices for these clients will be held/)).toBeInTheDocument();
  });
});
