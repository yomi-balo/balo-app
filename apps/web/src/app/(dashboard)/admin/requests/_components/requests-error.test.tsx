import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@/test/utils';
import { axe } from '@/test/axe';
import AdminRequestsError from '../error';
import AdminNewRequestError from '../new/error';
import { RequestsError } from './requests-error';

describe('RequestsError', () => {
  it('says nothing was saved and retries through reset', () => {
    const reset = vi.fn();
    render(<RequestsError title="Requests didn't load" reset={reset} />);
    expect(screen.getByText("Requests didn't load")).toBeInTheDocument();
    expect(screen.getByText(/nothing was saved/i)).toBeInTheDocument();
    screen.getByRole('button', { name: /try again/i }).click();
    expect(reset).toHaveBeenCalledTimes(1);
  });

  it('has no accessibility violations', async () => {
    const { container } = render(<RequestsError title="x" reset={() => {}} />);
    expect(await axe(container)).toHaveNoViolations();
  });

  it.each([
    ['requests', AdminRequestsError, "Requests didn't load"],
    ['new', AdminNewRequestError, "The setup form didn't load"],
  ] as const)(
    'the %s segment boundary renders its own title and never the digest',
    (_n, Boundary, title) => {
      const error = Object.assign(new Error('boom'), { digest: 'secret-digest' });
      render(<Boundary error={error} reset={() => {}} />);
      expect(screen.getByText(title)).toBeInTheDocument();
      expect(screen.queryByText(/secret-digest|boom/)).not.toBeInTheDocument();
    }
  );
});
