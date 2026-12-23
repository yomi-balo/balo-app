import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@/test/utils';
import userEvent from '@testing-library/user-event';
import { GenerationErrorBanner } from './generation-error-banner';

describe('GenerationErrorBanner', () => {
  describe('upload variant', () => {
    it('shows reason-specific copy and the Try again / Write it myself actions', async () => {
      const onRetry = vi.fn();
      const onWriteItMyself = vi.fn();
      const user = userEvent.setup();
      render(
        <GenerationErrorBanner
          reason="too_large"
          variant="upload"
          onRetry={onRetry}
          onWriteItMyself={onWriteItMyself}
        />
      );

      expect(screen.getByText(/a bit much to read/i)).toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: /try again/i }));
      expect(onRetry).toHaveBeenCalled();
      await user.click(screen.getByRole('button', { name: /write it myself instead/i }));
      expect(onWriteItMyself).toHaveBeenCalled();
    });
  });

  // BAL-708 — the model found no project in the uploaded files.
  describe('upload variant, no_project_content', () => {
    it('shows the no-project copy and only "Write it myself instead"', async () => {
      const onWriteItMyself = vi.fn();
      const user = userEvent.setup();
      render(
        <GenerationErrorBanner
          reason="no_project_content"
          variant="upload"
          onWriteItMyself={onWriteItMyself}
        />
      );

      expect(screen.getByText("We couldn't find a project in these files.")).toBeInTheDocument();
      expect(
        screen.getByText('Try a brief, RFP or scoping notes, or write it yourself.')
      ).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /try again/i })).not.toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: /write it myself instead/i }));
      // No click event: the handler takes an optional answer.
      expect(onWriteItMyself.mock.calls).toEqual([[]]);
    });
  });

  describe('describe variant', () => {
    it.each([
      [
        'no_project_content',
        "We couldn't find a project in what you added.",
        'Tell us in a sentence or two what you need done, or add a brief, RFP or scoping notes.',
        false,
      ],
      [
        'unreadable',
        "We couldn't read enough to draft a brief.",
        'Add a few words about what you need, or try different files.',
        true,
      ],
      [
        'empty_extraction',
        "We couldn't read enough to draft a brief.",
        'Add a few words about what you need, or try different files.',
        true,
      ],
      [
        'too_large',
        'These files are a bit much to read in one go.',
        'Try again with fewer or smaller documents.',
        true,
      ],
      ['timed_out', 'This is taking longer than expected.', 'What you added is still here.', true],
      [
        'enqueue_failed',
        'Something went wrong drafting your brief.',
        'What you added is still here.',
        true,
      ],
    ] as const)('words %s for text or files', (reason, headline, clause, retryable) => {
      render(<GenerationErrorBanner reason={reason} variant="describe" />);
      expect(screen.getByText(headline)).toBeInTheDocument();
      expect(screen.getByText(clause)).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /try again/i }) !== null).toBe(retryable);
    });

    it('wires Try again and "Use the form instead"', async () => {
      const onRetry = vi.fn();
      const onWriteItMyself = vi.fn();
      const user = userEvent.setup();
      render(
        <GenerationErrorBanner
          reason="unknown"
          variant="describe"
          onRetry={onRetry}
          onWriteItMyself={onWriteItMyself}
        />
      );
      await user.click(screen.getByRole('button', { name: /try again/i }));
      await user.click(screen.getByRole('button', { name: 'Use the form instead' }));
      expect(onRetry).toHaveBeenCalledTimes(1);
      expect(onWriteItMyself).toHaveBeenCalledTimes(1);
    });
  });

  describe('upload variant, needs_detail', () => {
    it('asks for a little more detail, since that step has nowhere to ask a question', () => {
      render(<GenerationErrorBanner reason="needs_detail" variant="upload" />);
      expect(screen.getByText('We need a little more detail to draft this.')).toBeInTheDocument();
    });
  });

  describe('review variant', () => {
    it('keeps the regenerate-failure copy for no_project_content', () => {
      render(<GenerationErrorBanner reason="no_project_content" variant="review" />);
      expect(screen.getByText(/your previous draft is unchanged/i)).toBeInTheDocument();
    });

    it('shows the fixed regenerate-failure copy and a Dismiss action', async () => {
      const onDismiss = vi.fn();
      const user = userEvent.setup();
      render(<GenerationErrorBanner reason="unknown" variant="review" onDismiss={onDismiss} />);

      expect(screen.getByText(/your previous draft is unchanged/i)).toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: /dismiss/i }));
      expect(onDismiss).toHaveBeenCalled();
    });
  });

  // BAL-589 — the case-conversion manual step's failure state.
  describe('case variant', () => {
    it('shows the SAME generic copy for every reason but the nothing-to-draft reasons', () => {
      const { rerender } = render(
        <GenerationErrorBanner reason="case_unavailable" variant="case" />
      );
      expect(
        screen.getByText("We couldn't draft a brief from this case — write it yourself below.")
      ).toBeInTheDocument();

      rerender(<GenerationErrorBanner reason="unknown" variant="case" />);
      expect(
        screen.getByText("We couldn't draft a brief from this case — write it yourself below.")
      ).toBeInTheDocument();
    });

    it('offers Try again and Dismiss, never Write it myself', async () => {
      const onRetry = vi.fn();
      const onDismiss = vi.fn();
      const user = userEvent.setup();
      render(
        <GenerationErrorBanner
          reason="case_unavailable"
          variant="case"
          onRetry={onRetry}
          onDismiss={onDismiss}
        />
      );

      expect(screen.queryByRole('button', { name: /write it myself/i })).not.toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: /try again/i }));
      expect(onRetry).toHaveBeenCalled();
      await user.click(screen.getByRole('button', { name: /dismiss/i }));
      expect(onDismiss).toHaveBeenCalled();
    });

    // X4a — no history to draft from: its own copy, and no Try again (nothing to retry).
    it('no_case_history gets its own copy and drops Try again', async () => {
      const onDismiss = vi.fn();
      const user = userEvent.setup();
      render(
        <GenerationErrorBanner reason="no_case_history" variant="case" onDismiss={onDismiss} />
      );

      expect(
        screen.getByText(
          "This case doesn't have any messages or call notes to draft from yet — write the brief yourself below."
        )
      ).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /try again/i })).not.toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: /dismiss/i }));
      expect(onDismiss).toHaveBeenCalled();
    });

    // BAL-708 — the model found no piece of work in the case history.
    it('no_project_content gets its own copy and drops Try again', async () => {
      const onDismiss = vi.fn();
      const user = userEvent.setup();
      render(
        <GenerationErrorBanner reason="no_project_content" variant="case" onDismiss={onDismiss} />
      );

      expect(
        screen.getByText(
          "We couldn't find a piece of work to scope in this case yet — write the brief yourself below."
        )
      ).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /try again/i })).not.toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: /dismiss/i }));
      expect(onDismiss).toHaveBeenCalled();
    });

    it('no_project_content takes priority over a startError', () => {
      render(
        <GenerationErrorBanner
          reason="no_project_content"
          variant="case"
          startError="Switch to the workspace this case belongs to."
        />
      );

      expect(
        screen.getByText(
          "We couldn't find a piece of work to scope in this case yet — write the brief yourself below."
        )
      ).toBeInTheDocument();
      expect(
        screen.queryByText('Switch to the workspace this case belongs to.')
      ).not.toBeInTheDocument();
    });

    // X4c — the start action's own error (rate limit, wrong workspace) replaces the generic copy.
    it('shows startError in place of the generic copy, and keeps Try again', () => {
      render(
        <GenerationErrorBanner
          reason="enqueue_failed"
          variant="case"
          startError="Switch to the workspace this case belongs to."
        />
      );

      expect(screen.getByText('Switch to the workspace this case belongs to.')).toBeInTheDocument();
      expect(
        screen.queryByText("We couldn't draft a brief from this case — write it yourself below.")
      ).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: /try again/i })).toBeInTheDocument();
    });

    // no_case_history wins even if a stale startError is still set.
    it('no_case_history takes priority over a startError', () => {
      render(
        <GenerationErrorBanner
          reason="no_case_history"
          variant="case"
          startError="Switch to the workspace this case belongs to."
        />
      );

      expect(
        screen.getByText(
          "This case doesn't have any messages or call notes to draft from yet — write the brief yourself below."
        )
      ).toBeInTheDocument();
    });
  });
});
