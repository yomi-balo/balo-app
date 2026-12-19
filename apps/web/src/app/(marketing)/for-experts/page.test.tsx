import { beforeEach, describe, expect, it, vi } from 'vitest';
import userEvent from '@testing-library/user-event';
import { render, screen, within } from '@/test/utils';
import { axe } from '@/test/axe';
import { track, MARKETING_PAGE_EVENTS } from '@/lib/analytics';
import ForExpertsPage, { metadata } from './page';

const mockTrack = vi.mocked(track);

vi.mock('../_shared/featured-faces', () => import('@/test/fixtures/featured-experts-stub'));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
  usePathname: () => '/for-experts',
}));

beforeEach(() => {
  vi.clearAllMocks();
});

describe('/for-experts — metadata', () => {
  it('is indexable with its own title, description and canonical', () => {
    expect(metadata.robots).toBeUndefined();
    expect(metadata.title).toBe('For Salesforce experts — Balo');
    expect(metadata.description).toBeTruthy();
    expect(metadata.alternates?.canonical).toBe('/for-experts');
  });
});

describe('/for-experts — structure', () => {
  it('renders one h1 inside a single main, with one contentinfo landmark', () => {
    render(<ForExpertsPage />);
    const headings = screen.getAllByRole('heading', { level: 1 });
    expect(headings).toHaveLength(1);
    expect(headings[0]).toHaveTextContent('Do the work you’re best at.');
    expect(screen.getAllByRole('main')).toHaveLength(1);
    expect(screen.getAllByRole('contentinfo')).toHaveLength(1);
  });

  it('renders the four section headings in order', () => {
    render(<ForExpertsPage />);
    const names = screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent);
    expect(names).toEqual([
      'Why experts choose Balo',
      'Four steps to your first project.',
      'Who we look for',
      'Run a Salesforce consultancy?',
      'Ready to join the top 1%?',
    ]);
  });

  it('offers no "Start a project" button (there is no project panel on this page)', () => {
    render(<ForExpertsPage />);
    expect(screen.queryByRole('button', { name: /start a project/i })).not.toBeInTheDocument();
  });

  it('keeps the decorative request and payment-terms cards out of the accessibility tree', () => {
    const { container } = render(<ForExpertsPage />);
    const mocks = container.querySelector('.mk4-fe-mocks');
    expect(mocks).toHaveAttribute('aria-hidden', 'true');
    expect(mocks?.textContent).toContain('Set by you');
  });

  it('hides the step numbers from assistive tech and keeps the steps an ordered list', () => {
    const { container } = render(<ForExpertsPage />);
    const join = container.querySelector('section#join') as HTMLElement;
    expect(join).not.toBeNull();
    const steps = within(join).getAllByRole('listitem');
    expect(steps).toHaveLength(4);
    for (const num of join.querySelectorAll('.mk4-fe-step-num')) {
      expect(num).toHaveAttribute('aria-hidden', 'true');
    }
    expect(within(join).getByRole('heading', { level: 3, name: 'We review' })).toBeInTheDocument();
  });

  it('labels the two chip lists and renders every product and help area', () => {
    render(<ForExpertsPage />);
    const products = screen.getByRole('list', { name: 'Products' });
    expect(within(products).getAllByRole('listitem')).toHaveLength(10);
    const help = screen.getByRole('list', { name: 'How you help' });
    expect(within(help).getAllByRole('listitem')).toHaveLength(4);
  });

  it('has no axe violations', async () => {
    const { container } = render(<ForExpertsPage />);
    expect(await axe(container)).toHaveNoViolations();
  });
});

describe('/for-experts — links', () => {
  it('sends all four apply links to /expert/apply', () => {
    const { container } = render(<ForExpertsPage />);
    const footer = container.querySelector('footer');
    const apply = [
      ...screen.getAllByRole('link', { name: 'Apply to join' }),
      screen.getByRole('link', { name: 'Apply and add your team' }),
    ].filter((link) => !footer?.contains(link));
    expect(apply).toHaveLength(4);
    for (const link of apply) expect(link).toHaveAttribute('href', '/expert/apply');
  });

  it('points "How joining works" at the #join section that exists', () => {
    const { container } = render(<ForExpertsPage />);
    expect(screen.getByRole('link', { name: 'How joining works' })).toHaveAttribute(
      'href',
      '#join'
    );
    expect(container.querySelector('#join')).not.toBeNull();
  });

  it('sends the closing "Talk to our team" to /contact', () => {
    render(<ForExpertsPage />);
    expect(screen.getByRole('link', { name: 'Talk to our team' })).toHaveAttribute(
      'href',
      '/contact'
    );
  });
});

describe('/for-experts — tracking', () => {
  it.each([
    ['Apply to join', 0, 'hero'],
    ['How joining works', 0, 'hero'],
    ['Apply to join', 1, 'steps'],
    ['Apply and add your team', 0, 'agency'],
    ['Apply to join', 2, 'final'],
    ['Talk to our team', 0, 'final'],
  ] as const)('"%s" (#%i) fires cta_clicked with placement %s', async (label, index, placement) => {
    const user = userEvent.setup();
    render(<ForExpertsPage />);

    await user.click(screen.getAllByRole('link', { name: label })[index] as HTMLElement);

    expect(mockTrack).toHaveBeenCalledTimes(1);
    expect(mockTrack).toHaveBeenCalledWith(MARKETING_PAGE_EVENTS.CTA_CLICKED, {
      page: 'for-experts',
      placement,
      label,
    });
  });
});
