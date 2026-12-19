import { use } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { act, render, screen } from '@/test/utils';
import { MarketingHomeV4 } from './marketing-home-v4';

// Both featured components (the experts section and the closing band's faces row) suspend forever,
// as they would while the experts query is in flight: the page must still render everything else,
// with the skeleton standing in.
const { pending } = vi.hoisted(() => ({ pending: new Promise<never>(() => undefined) }));

vi.mock('./featured-experts', () => ({
  FeaturedExperts: (): never => use(pending),
}));
vi.mock('../_shared/featured-faces', () => ({
  FeaturedFaces: (): never => use(pending),
}));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
  usePathname: () => '/',
}));
vi.mock('@/hooks/use-mobile', () => ({ useIsMobile: () => false }));

async function renderHome(): Promise<ReturnType<typeof render>> {
  let result: ReturnType<typeof render> | undefined;
  await act(async () => {
    result = render(<MarketingHomeV4 isLoggedIn={false} />);
  });
  if (result === undefined) throw new Error('render did not run');
  return result;
}

describe('MarketingHomeV4 — featured experts still loading', () => {
  it('streams the rest of the page with the skeleton in the experts slot', async () => {
    const { container } = await renderHome();

    expect(screen.getByRole('heading', { level: 1 })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Tell us what you need.' })).toBeInTheDocument();
    const experts = container.querySelector('#experts');
    expect(experts).toHaveAttribute('aria-busy', 'true');
    expect(container.querySelectorAll('#experts .mk4-expert-skel')).toHaveLength(3);
  });

  it('shows no faces row while loading (its fallback is empty)', async () => {
    const { container } = await renderHome();

    expect(container.querySelector('#final')).not.toBeNull();
    expect(container.querySelector('#final .mk4-faces')).toBeNull();
  });
});
