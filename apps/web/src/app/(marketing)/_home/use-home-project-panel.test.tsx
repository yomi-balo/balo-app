import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, render, renderHook, screen, waitFor } from '@testing-library/react';
import { consumePendingHomeProject } from '@/lib/marketing/pending-home-project';
import { prefetchHomeProjectPanel, useHomeProjectPanel } from './use-home-project-panel';

vi.mock('@/lib/marketing/pending-home-project', () => ({
  consumePendingHomeProject: vi.fn(),
}));

interface StubProps {
  open?: unknown;
  resumeDraft?: unknown;
  isLoggedIn?: unknown;
  seed?: unknown;
  onClose?: () => void;
}

// A data-attribute stub for the lazily mounted `./home-project-panel`, so these tests observe
// what the host passes without pulling in Tiptap or the auth modal.
vi.mock('./home-project-panel', () => ({
  HomeProjectPanel: (props: StubProps) => (
    <div
      data-testid="panel-stub"
      data-open={String(props.open)}
      data-resume-draft={String(props.resumeDraft)}
      data-is-logged-in={String(props.isLoggedIn)}
      data-seed={JSON.stringify(props.seed ?? null)}
    >
      <button type="button" onClick={props.onClose}>
        close
      </button>
    </div>
  ),
}));

const consumeMock = vi.mocked(consumePendingHomeProject);

beforeEach(() => {
  vi.clearAllMocks();
  consumeMock.mockReturnValue(false);
});

function Host({ isLoggedIn, onResume }: Readonly<{ isLoggedIn: boolean; onResume?: () => void }>) {
  const { open, panel } = useHomeProjectPanel({ isLoggedIn, onResume });
  return (
    <>
      <button type="button" onClick={() => open({ describeText: 'Migrate to Sales Cloud' })}>
        open seeded
      </button>
      <button type="button" onClick={() => open()}>
        open bare
      </button>
      {panel}
    </>
  );
}

describe('useHomeProjectPanel — open and close', () => {
  it('renders no panel until open() is called', () => {
    const { result } = renderHook(() => useHomeProjectPanel({ isLoggedIn: false }));
    expect(result.current.panel).toBeNull();
  });

  it('open(seed) mounts the panel with the seed, resumeDraft false and the isLoggedIn gate', async () => {
    render(<Host isLoggedIn={false} />);
    await act(async () => {
      screen.getByRole('button', { name: 'open seeded' }).click();
    });
    const stub = await screen.findByTestId('panel-stub');
    expect(stub).toHaveAttribute('data-open', 'true');
    expect(stub).toHaveAttribute('data-resume-draft', 'false');
    expect(stub).toHaveAttribute('data-is-logged-in', 'false');
    expect(JSON.parse(stub.getAttribute('data-seed') ?? 'null')).toEqual({
      describeText: 'Migrate to Sales Cloud',
    });
  });

  it('open() with no seed passes none through', async () => {
    render(<Host isLoggedIn />);
    await act(async () => {
      screen.getByRole('button', { name: 'open bare' }).click();
    });
    const stub = await screen.findByTestId('panel-stub');
    expect(stub).toHaveAttribute('data-seed', 'null');
    expect(stub).toHaveAttribute('data-is-logged-in', 'true');
  });

  it('closing keeps the panel mounted but marks it closed', async () => {
    render(<Host isLoggedIn />);
    await act(async () => {
      screen.getByRole('button', { name: 'open bare' }).click();
    });
    await screen.findByTestId('panel-stub');
    await act(async () => {
      screen.getByRole('button', { name: 'close' }).click();
    });
    expect(screen.getByTestId('panel-stub')).toHaveAttribute('data-open', 'false');
    expect(screen.getByTestId('panel-stub')).toHaveAttribute('data-resume-draft', 'false');
  });
});

describe('useHomeProjectPanel — resume after sign-in', () => {
  it('a marker while signed in opens with resumeDraft, calls onResume once and consumes the marker', async () => {
    consumeMock.mockReturnValue(true);
    const onResume = vi.fn();
    render(<Host isLoggedIn onResume={onResume} />);
    const stub = await screen.findByTestId('panel-stub');
    expect(stub).toHaveAttribute('data-open', 'true');
    expect(stub).toHaveAttribute('data-resume-draft', 'true');
    expect(onResume).toHaveBeenCalledTimes(1);
    expect(consumeMock).toHaveBeenCalledTimes(1);
  });

  it('works without an onResume callback', async () => {
    consumeMock.mockReturnValue(true);
    render(<Host isLoggedIn />);
    expect(await screen.findByTestId('panel-stub')).toHaveAttribute('data-resume-draft', 'true');
  });

  it('signed in with no marker opens nothing and never calls onResume', () => {
    const onResume = vi.fn();
    render(<Host isLoggedIn onResume={onResume} />);
    expect(screen.queryByTestId('panel-stub')).not.toBeInTheDocument();
    expect(onResume).not.toHaveBeenCalled();
  });

  it('signed out never reads the marker', () => {
    consumeMock.mockReturnValue(true);
    const onResume = vi.fn();
    render(<Host isLoggedIn={false} onResume={onResume} />);
    expect(consumeMock).not.toHaveBeenCalled();
    expect(screen.queryByTestId('panel-stub')).not.toBeInTheDocument();
    expect(onResume).not.toHaveBeenCalled();
  });

  it('a new inline onResume does not retrigger the consume effect', async () => {
    consumeMock.mockReturnValueOnce(true).mockReturnValue(false);
    const first = vi.fn();
    const second = vi.fn();
    const { rerender } = render(<Host isLoggedIn onResume={first} />);
    await screen.findByTestId('panel-stub');
    rerender(<Host isLoggedIn onResume={second} />);
    expect(consumeMock).toHaveBeenCalledTimes(1);
    expect(first).toHaveBeenCalledTimes(1);
    expect(second).not.toHaveBeenCalled();
  });

  it('consumes the marker when the visitor signs in after mount', async () => {
    const onResume = vi.fn();
    const { rerender } = render(<Host isLoggedIn={false} onResume={onResume} />);
    expect(consumeMock).not.toHaveBeenCalled();
    consumeMock.mockReturnValue(true);
    rerender(<Host isLoggedIn onResume={onResume} />);
    await waitFor(() => expect(onResume).toHaveBeenCalledTimes(1));
    expect(await screen.findByTestId('panel-stub')).toHaveAttribute('data-resume-draft', 'true');
  });
});

describe('prefetchHomeProjectPanel', () => {
  it('resolves without throwing', () => {
    expect(() => prefetchHomeProjectPanel()).not.toThrow();
  });
});
