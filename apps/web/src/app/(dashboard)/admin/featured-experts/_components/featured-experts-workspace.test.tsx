import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@/test/utils';
import { axe } from '@/test/axe';

const { mockRefresh, mockSetFeatured, mockToastSuccess, mockToastError, mockCapture } = vi.hoisted(
  () => ({
    mockRefresh: vi.fn(),
    mockSetFeatured: vi.fn(),
    mockToastSuccess: vi.fn(),
    mockToastError: vi.fn(),
    mockCapture: vi.fn(),
  })
);

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: mockRefresh }) }));
vi.mock('../_actions/set-expert-featured-on-home', () => ({
  setExpertFeaturedOnHomeAction: (...a: unknown[]) => mockSetFeatured(...a),
}));
vi.mock('sonner', () => ({
  toast: {
    success: (...a: unknown[]) => mockToastSuccess(...a),
    error: (...a: unknown[]) => mockToastError(...a),
  },
}));
vi.mock('@sentry/nextjs', () => ({ captureException: (...a: unknown[]) => mockCapture(...a) }));

import { FeaturedExpertsWorkspace } from './featured-experts-workspace';
import type { FeaturingCandidateDto } from '../_lib/featured-experts-types';

const DANA: FeaturingCandidateDto = {
  expertProfileId: 'p-1',
  username: 'dana-lee',
  name: 'Dana Lee',
  headline: 'Agentforce architect',
  countryCode: 'AU',
  featured: true,
};
const SAM: FeaturingCandidateDto = {
  expertProfileId: 'p-2',
  username: 'sam-ng',
  name: 'Sam Ng',
  headline: null,
  countryCode: null,
  featured: false,
};

beforeEach(() => {
  vi.clearAllMocks();
  mockSetFeatured.mockResolvedValue({ success: true, message: 'Done.' });
});

describe('FeaturedExpertsWorkspace', () => {
  it('lists each expert with country, headline, profile link and a switch that mirrors their state', () => {
    render(<FeaturedExpertsWorkspace candidates={[DANA, SAM]} canManage />);

    expect(
      screen.getByRole('heading', { level: 1, name: 'Home page experts' })
    ).toBeInTheDocument();
    expect(screen.getByText('Agentforce architect')).toBeInTheDocument();
    expect(screen.getByText('AU')).toBeInTheDocument();
    const links = screen.getAllByRole('link', { name: 'View profile' });
    expect(links.map((link) => link.getAttribute('href'))).toEqual([
      '/experts/dana-lee',
      '/experts/sam-ng',
    ]);
    expect(screen.getByRole('switch', { name: 'Dana Lee' })).toBeChecked();
    expect(screen.getByRole('switch', { name: 'Sam Ng' })).not.toBeChecked();
  });

  it('explains how many are featured and how the home page uses them', () => {
    render(<FeaturedExpertsWorkspace candidates={[DANA, SAM]} canManage />);

    expect(
      screen.getByText(/1 featured\. The home page shows 1 at a time, drawn at random/)
    ).toBeInTheDocument();
  });

  it('caps the "shows N at a time" count at the number of cards the home displays', () => {
    const many = ['a', 'b', 'c', 'd', 'e'].map((id) => ({
      ...DANA,
      expertProfileId: id,
      username: id,
      name: `Expert ${id}`,
    }));

    render(<FeaturedExpertsWorkspace candidates={many} canManage />);

    expect(screen.getByText(/5 featured\. The home page shows 3 at a time/)).toBeInTheDocument();
  });

  it('says what happens when nobody is featured, without framing it as a failure', () => {
    render(<FeaturedExpertsWorkspace candidates={[SAM]} canManage />);

    expect(screen.getByText(/No experts are featured yet/)).toBeInTheDocument();
  });

  it('invites staff to approve experts when there are none to feature', () => {
    render(<FeaturedExpertsWorkspace candidates={[]} canManage />);

    expect(screen.getByText('Approve an expert to feature them')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Review applications' })).toHaveAttribute(
      'href',
      '/admin/applications'
    );
  });

  it('features an expert, toasts the result and refreshes the list', async () => {
    mockSetFeatured.mockResolvedValue({ success: true, message: 'Featured. Welcome aboard.' });
    render(<FeaturedExpertsWorkspace candidates={[DANA, SAM]} canManage />);

    fireEvent.click(screen.getByRole('switch', { name: 'Sam Ng' }));

    await waitFor(() => expect(mockToastSuccess).toHaveBeenCalledWith('Featured. Welcome aboard.'));
    expect(mockSetFeatured).toHaveBeenCalledWith({ expertProfileId: 'p-2', featured: true });
    expect(mockRefresh).toHaveBeenCalled();
  });

  it('removes a featured expert', async () => {
    render(<FeaturedExpertsWorkspace candidates={[DANA, SAM]} canManage />);

    fireEvent.click(screen.getByRole('switch', { name: 'Dana Lee' }));

    await waitFor(() =>
      expect(mockSetFeatured).toHaveBeenCalledWith({ expertProfileId: 'p-1', featured: false })
    );
  });

  it('shows the action error in a toast and still refreshes to the saved state', async () => {
    mockSetFeatured.mockResolvedValue({ success: false, error: 'Not eligible.' });
    render(<FeaturedExpertsWorkspace candidates={[DANA, SAM]} canManage />);

    fireEvent.click(screen.getByRole('switch', { name: 'Sam Ng' }));

    await waitFor(() => expect(mockToastError).toHaveBeenCalledWith('Not eligible.'));
    expect(mockToastSuccess).not.toHaveBeenCalled();
    expect(mockRefresh).toHaveBeenCalled();
  });

  it('reports an unexpected throw to Sentry, toasts a calm message and refreshes', async () => {
    const boom = new Error('network');
    mockSetFeatured.mockRejectedValue(boom);
    render(<FeaturedExpertsWorkspace candidates={[DANA, SAM]} canManage />);

    fireEvent.click(screen.getByRole('switch', { name: 'Sam Ng' }));

    await waitFor(() => expect(mockCapture).toHaveBeenCalledWith(boom));
    expect(mockToastError).toHaveBeenCalledWith(
      'Something went wrong. Check the list before trying again.'
    );
    expect(mockRefresh).toHaveBeenCalled();
  });

  it('disables every switch while one change is in flight', async () => {
    let resolveAction: (value: { success: true; message: string }) => void = () => undefined;
    mockSetFeatured.mockReturnValue(new Promise((resolve) => (resolveAction = resolve)));
    render(<FeaturedExpertsWorkspace candidates={[DANA, SAM]} canManage />);

    fireEvent.click(screen.getByRole('switch', { name: 'Sam Ng' }));

    await waitFor(() => expect(screen.getByRole('switch', { name: 'Dana Lee' })).toBeDisabled());
    expect(screen.getByRole('switch', { name: 'Sam Ng' })).toHaveAttribute('aria-busy', 'true');

    resolveAction({ success: true, message: 'Done.' });
    await waitFor(() => expect(screen.getByRole('switch', { name: 'Dana Lee' })).toBeEnabled());
  });

  it('is read-only for staff without the permission, and says why', () => {
    render(<FeaturedExpertsWorkspace candidates={[DANA, SAM]} canManage={false} />);

    expect(screen.getByRole('switch', { name: 'Dana Lee' })).toBeDisabled();
    expect(screen.getByRole('switch', { name: 'Sam Ng' })).toBeDisabled();
    expect(screen.getByText(/You can see this list but not change it/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('switch', { name: 'Sam Ng' }));
    expect(mockSetFeatured).not.toHaveBeenCalled();
  });

  it('has no accessibility violations', async () => {
    const { container } = render(<FeaturedExpertsWorkspace candidates={[DANA, SAM]} canManage />);
    expect(await axe(container)).toHaveNoViolations();
  });
});
