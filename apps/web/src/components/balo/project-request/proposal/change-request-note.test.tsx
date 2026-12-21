import { describe, it, expect, vi } from 'vitest';
import userEvent from '@testing-library/user-event';
import { render, screen } from '@/test/utils';
import { ChangeRequestNote, asChangeSection, CHANGE_SECTION_NOUN } from './change-request-note';

function renderNote(overrides: Partial<React.ComponentProps<typeof ChangeRequestNote>> = {}): {
  onToggle: ReturnType<typeof vi.fn>;
} {
  const onToggle = vi.fn();
  render(
    <ChangeRequestNote
      section="pricing"
      clientName="Luke"
      company="Balo"
      note="Lift the workshop into scope."
      addressed={false}
      onToggle={onToggle}
      {...overrides}
    />
  );
  return { onToggle };
}

describe('ChangeRequestNote', () => {
  it('names a Balo requester as "{first} @ Balo", never a client company', () => {
    renderNote();
    expect(screen.getByText('Luke @ Balo')).toBeInTheDocument();
    expect(screen.getByText(/asked for a change to the pricing/)).toBeInTheDocument();
    expect(screen.getByText(/“Lift the workshop into scope\.”/)).toBeInTheDocument();
    expect(screen.queryByText(/Northwind/)).not.toBeInTheDocument();
  });

  it('names a client requester by their full attribution', () => {
    renderNote({ clientName: 'Dana Whitfield', company: 'Northwind' });
    expect(screen.getByText('Dana Whitfield @ Northwind')).toBeInTheDocument();
  });

  it('shows the bare name when no company is passed', () => {
    renderNote({ company: undefined });
    expect(screen.getByText('Luke')).toBeInTheDocument();
  });

  it('collapses to "Marked as addressed" and offers Show note', async () => {
    const user = userEvent.setup();
    const { onToggle } = renderNote({ addressed: true });
    expect(screen.getByText('Marked as addressed')).toBeInTheDocument();
    expect(screen.queryByText(/Lift the workshop/)).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Show note' }));
    expect(onToggle).toHaveBeenCalledTimes(1);
  });

  it('offers Mark as addressed while open', async () => {
    const user = userEvent.setup();
    const { onToggle } = renderNote();
    await user.click(screen.getByRole('button', { name: 'Mark as addressed' }));
    expect(onToggle).toHaveBeenCalledTimes(1);
  });
});

describe('asChangeSection', () => {
  it('narrows known sections and reads anything else as general', () => {
    expect(asChangeSection('terms')).toBe('terms');
    expect(asChangeSection('mystery')).toBe('general');
    expect(CHANGE_SECTION_NOUN.general).toBe('the proposal');
  });
});
