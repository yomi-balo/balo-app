import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, act } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const mockCapture = vi.fn();
vi.mock('@sentry/nextjs', () => ({ captureException: (...a: unknown[]) => mockCapture(...a) }));

import { CopySignupLink } from './copy-signup-link';

const writeText = vi.fn();

/** `userEvent.setup()` installs its own clipboard stub, so ours goes in AFTER it. */
function stubClipboard(): void {
  Object.defineProperty(globalThis.navigator, 'clipboard', {
    value: { writeText },
    configurable: true,
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  stubClipboard();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('CopySignupLink', () => {
  it('copies the sign-up URL and confirms, then settles back', async () => {
    writeText.mockResolvedValue(undefined);
    const user = userEvent.setup();
    stubClipboard();
    render(<CopySignupLink />);

    await user.click(screen.getByRole('button', { name: 'Copy sign-up link' }));

    expect(writeText).toHaveBeenCalledWith(`${globalThis.location.origin}/signup`);
    expect(await screen.findByRole('button', { name: 'Link copied' })).toBeInTheDocument();
  });

  it('settles back to idle after the confirmation delay', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    writeText.mockResolvedValue(undefined);
    render(<CopySignupLink variant="outline" />);

    await act(async () => {
      screen.getByRole('button').click();
    });
    expect(screen.getByRole('button', { name: 'Link copied' })).toBeInTheDocument();

    await act(async () => {
      vi.advanceTimersByTime(2300);
    });
    expect(screen.getByRole('button', { name: 'Copy sign-up link' })).toBeInTheDocument();
  });

  it('says so when the browser refuses the write', async () => {
    const refusal = new Error('denied');
    writeText.mockRejectedValue(refusal);
    const user = userEvent.setup();
    stubClipboard();
    render(<CopySignupLink />);

    await user.click(screen.getByRole('button'));

    expect(await screen.findByRole('button', { name: 'Copy didn’t work' })).toBeInTheDocument();
    expect(mockCapture).toHaveBeenCalledWith(refusal);
  });

  it('shows the URL in a selectable read-only field on refusal and does not auto-reset', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    writeText.mockRejectedValue(new Error('denied'));
    render(<CopySignupLink />);

    expect(screen.queryByRole('textbox', { name: 'Sign-up link' })).not.toBeInTheDocument();
    await act(async () => {
      screen.getByRole('button').click();
    });

    const field = screen.getByRole('textbox', { name: 'Sign-up link' });
    expect(field).toHaveAttribute('readonly');
    expect(field).toHaveValue(`${globalThis.location.origin}/signup`);

    await act(async () => {
      vi.advanceTimersByTime(10_000);
    });
    expect(screen.getByRole('button', { name: 'Copy didn’t work' })).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: 'Sign-up link' })).toBeInTheDocument();
  });

  it('selects the whole URL when the fallback field is focused', async () => {
    writeText.mockRejectedValue(new Error('denied'));
    const user = userEvent.setup();
    stubClipboard();
    render(<CopySignupLink />);
    await user.click(screen.getByRole('button'));

    const field = await screen.findByRole('textbox', { name: 'Sign-up link' });
    await user.click(field);
    expect((field as HTMLInputElement).selectionStart).toBe(0);
    expect((field as HTMLInputElement).selectionEnd).toBe((field as HTMLInputElement).value.length);
  });

  it('says so when the clipboard API throws synchronously', async () => {
    writeText.mockImplementation(() => {
      throw new Error('insecure context');
    });
    const user = userEvent.setup();
    stubClipboard();
    render(<CopySignupLink />);

    await user.click(screen.getByRole('button'));

    expect(await screen.findByRole('button', { name: 'Copy didn’t work' })).toBeInTheDocument();
    expect(mockCapture).toHaveBeenCalledTimes(1);
  });

  it('settles as refused, without throwing, when there is no clipboard API', async () => {
    const user = userEvent.setup();
    render(<CopySignupLink />);
    Object.defineProperty(globalThis.navigator, 'clipboard', {
      value: undefined,
      configurable: true,
    });

    await user.click(screen.getByRole('button'));

    expect(await screen.findByRole('button', { name: 'Copy didn’t work' })).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: 'Sign-up link' })).toBeInTheDocument();
    expect(mockCapture).not.toHaveBeenCalled();
  });
});
