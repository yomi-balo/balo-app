import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen } from '@/test/utils';
import userEvent from '@testing-library/user-event';
import { axe } from '@/test/axe';
import { GstSummaryDownload } from './gst-summary-download';
import { AU_ENTITY, IE_ENTITY } from './tax-config-fixtures';

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-21T00:00:00.000Z'));
});

afterEach(() => {
  vi.useRealTimers();
});

describe('GstSummaryDownload', () => {
  it('offers each billing company and the last 24 months, newest first', () => {
    render(<GstSummaryDownload entities={[AU_ENTITY, IE_ENTITY]} />);

    const entity = screen.getByLabelText('Billing company');
    expect(entity).toHaveDisplayValue('Balo AU');
    expect(screen.getByRole('option', { name: 'Balo IE' })).toBeInTheDocument();

    const options = screen.getAllByRole('option', { name: /\d{4}$/ });
    expect(options).toHaveLength(24);
    expect(options[0]).toHaveTextContent('December 2026');
    expect(options[23]).toHaveTextContent('January 2025');
  });

  it('starts on the month just finished and points the download link at the route', () => {
    render(<GstSummaryDownload entities={[AU_ENTITY]} />);

    expect(screen.getByLabelText('Month')).toHaveDisplayValue('November 2026');
    const link = screen.getByRole('link', { name: 'Download CSV' });
    expect(link).toHaveAttribute('href', '/admin/config/tax/gst-summary?entity=AU&month=2026-11');
    expect(link).toHaveAttribute('download');
  });

  it('rebuilds the link when the company or month changes', async () => {
    render(<GstSummaryDownload entities={[AU_ENTITY, IE_ENTITY]} />);

    await userEvent.selectOptions(screen.getByLabelText('Billing company'), 'IE');
    await userEvent.selectOptions(screen.getByLabelText('Month'), '2026-07');

    expect(screen.getByRole('link', { name: 'Download CSV' })).toHaveAttribute(
      'href',
      '/admin/config/tax/gst-summary?entity=IE&month=2026-07'
    );
  });

  it('has no accessibility violations', async () => {
    const { container } = render(<GstSummaryDownload entities={[AU_ENTITY]} />);
    expect(await axe(container)).toHaveNoViolations();
  });
});
