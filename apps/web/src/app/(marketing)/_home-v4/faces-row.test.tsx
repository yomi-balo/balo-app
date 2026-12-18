import { describe, expect, it, vi } from 'vitest';
import { render } from '@/test/utils';
import type { ExpertCardData } from '@/components/expert/expert-card.types';
import { FacesRow } from './faces-row';

vi.mock('@/lib/storage/avatar-url', () => ({
  getAvatarUrl: (key: string | null) => key,
}));

function makeExpert(id: string, avatarUrl: string | null): ExpertCardData {
  return { id, avatarUrl } as ExpertCardData;
}

describe('FacesRow', () => {
  it('renders one decorative photo per expert that has one', () => {
    const { container } = render(
      <FacesRow
        experts={[
          makeExpert('a', 'https://cdn.example.com/a.jpg'),
          makeExpert('b', null),
          makeExpert('c', 'https://cdn.example.com/c.jpg'),
          makeExpert('d', 'https://cdn.example.com/d.jpg'),
        ]}
      />
    );

    const faces = container.querySelectorAll('.mk4-faces .mk4-face');
    expect(faces).toHaveLength(3);
    for (const face of faces) expect(face).toHaveAttribute('alt', '');
  });

  it('renders nothing with fewer than three photos', () => {
    const { container } = render(
      <FacesRow
        experts={[
          makeExpert('a', 'https://cdn.example.com/a.jpg'),
          makeExpert('b', 'https://cdn.example.com/b.jpg'),
          makeExpert('c', null),
        ]}
      />
    );
    expect(container).toBeEmptyDOMElement();
  });

  it('renders nothing for no experts', () => {
    const { container } = render(<FacesRow experts={[]} />);
    expect(container).toBeEmptyDOMElement();
  });
});
