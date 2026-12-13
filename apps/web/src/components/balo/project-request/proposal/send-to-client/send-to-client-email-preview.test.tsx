import { describe, it, expect, vi } from 'vitest';
import userEvent from '@testing-library/user-event';
import { render, screen } from '@/test/utils';

vi.mock('@/components/balo/rich-text-editor', () => ({
  RichTextViewer: ({ value }: { value: string }) => <div data-testid="note-viewer">{value}</div>,
}));

import { Dialog, DialogContent } from '@/components/ui/dialog';
import { SendToClientEmailPreview } from './send-to-client-email-preview';

const SUMMARY = {
  total: 'A$78,000, fixed price',
  timeline: '12 weeks',
  payment: '30% upfront, 70% on delivery',
};

function renderPreview(
  overrides: Partial<React.ComponentProps<typeof SendToClientEmailPreview>> = {}
): { onBack: ReturnType<typeof vi.fn> } {
  const onBack = vi.fn();
  render(
    <Dialog open>
      <DialogContent>
        <SendToClientEmailPreview
          contactFirstName="Dana"
          ownerName="Alex Rivera"
          ownerFirstName="Alex"
          repliesFiled={false}
          proposalTitle="CPQ implementation"
          proposalVersion={2}
          expertName="Priya Nair"
          expertOrgName="CloudPeak"
          summary={SUMMARY}
          noteHtml={null}
          attachPdf
          onBack={onBack}
          {...overrides}
        />
      </DialogContent>
    </Dialog>
  );
  return { onBack };
}

describe('SendToClientEmailPreview', () => {
  it('lists From, Subject, Preview and Attached from the shared copy helpers', () => {
    renderPreview();
    expect(screen.getByText('Alex Rivera via Balo')).toBeInTheDocument();
    expect(screen.getByText('Proposal: CPQ implementation')).toBeInTheDocument();
    expect(
      screen.getByText('Your proposal is ready to review. Full PDF attached.')
    ).toBeInTheDocument();
    expect(screen.getByText(/Proposal PDF, version 2/)).toBeInTheDocument();
  });

  it('renders the email body in the template order with client-price summary rows', () => {
    renderPreview();
    expect(screen.getByRole('heading', { name: 'Your proposal is ready to review' })).toBeVisible();
    expect(screen.getByText('Alex Rivera @ Balo sent it.')).toBeInTheDocument();
    expect(screen.getByText('Hi Dana,')).toBeInTheDocument();
    expect(
      screen.getByText('Prepared by Priya Nair @ CloudPeak, a Salesforce expert vetted by Balo.')
    ).toBeInTheDocument();
    expect(screen.getByText('A$78,000, fixed price')).toBeInTheDocument();
    expect(screen.getByText('12 weeks')).toBeInTheDocument();
    expect(screen.getByText('30% upfront, 70% on delivery')).toBeInTheDocument();
    expect(screen.getByText('Review proposal on Balo')).toBeInTheDocument();
    expect(
      screen.getByText('Questions? Reply to this email. It goes to Alex.')
    ).toBeInTheDocument();
  });

  it('says a reply is saved with the proposal once replies are filed', () => {
    renderPreview({ repliesFiled: true });
    expect(
      screen.getByText(
        'Questions? Reply to this email. It goes to Alex and is saved with your proposal on Balo.'
      )
    ).toBeInTheDocument();
    expect(
      screen.queryByText('Questions? Reply to this email. It goes to Alex.')
    ).not.toBeInTheDocument();
  });

  it('names an independent expert without an agency', () => {
    renderPreview({ expertOrgName: null });
    expect(
      screen.getByText('Prepared by Priya Nair, a Salesforce expert vetted by Balo.')
    ).toBeInTheDocument();
  });

  it('shows the note, led by its first sentence in the preview line', () => {
    renderPreview({ noteHtml: '<p>Great to speak. More below.</p>' });
    expect(screen.getByText('A note from Alex')).toBeInTheDocument();
    expect(screen.getByTestId('note-viewer')).toHaveTextContent('Great to speak.');
    expect(screen.getByText('Great to speak. Full PDF attached.')).toBeInTheDocument();
  });

  it('omits the note block and the attachment when there is neither', () => {
    renderPreview({ attachPdf: false });
    expect(screen.queryByText(/A note from/)).not.toBeInTheDocument();
    expect(screen.queryByText('The full proposal is attached')).not.toBeInTheDocument();
    expect(screen.queryByText('Attached')).not.toBeInTheDocument();
    expect(screen.getByText('Your proposal is ready to review.')).toBeInTheDocument();
  });

  it('never says the email was opened', () => {
    renderPreview({ noteHtml: '<p>Hello there.</p>' });
    expect(document.body.textContent).not.toMatch(/opened (the|your) email/i);
  });

  it('goes back to editing', async () => {
    const user = userEvent.setup();
    const { onBack } = renderPreview();
    await user.click(screen.getByRole('button', { name: 'Back to editing' }));
    expect(onBack).toHaveBeenCalledTimes(1);
  });
});
