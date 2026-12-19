import { describe, expect, it } from 'vitest';
import { render, screen, within } from '@/test/utils';
import { ComparisonTable } from './comparison-table';
import { COMPARISON } from './copy';

describe('ComparisonTable — explicit ARIA roles', () => {
  it('keeps real table elements and gives each an explicit role (Safari drops them under display: block)', () => {
    const { container } = render(<ComparisonTable />);

    const table = screen.getByRole('table');
    expect(table.tagName).toBe('TABLE');

    expect(within(table).getAllByRole('rowgroup')).toHaveLength(2);
    expect(within(table).getAllByRole('row')).toHaveLength(COMPARISON.rows.length + 1);
    expect(within(table).getAllByRole('columnheader')).toHaveLength(COMPARISON.columns.length);
    expect(within(table).getAllByRole('rowheader')).toHaveLength(COMPARISON.rows.length);
    expect(within(table).getAllByRole('cell')).toHaveLength(COMPARISON.rows.length * 2);

    for (const el of container.querySelectorAll('th[scope="col"]')) {
      expect(el).toHaveAttribute('role', 'columnheader');
    }
    for (const el of container.querySelectorAll('th[scope="row"]')) {
      expect(el).toHaveAttribute('role', 'rowheader');
    }
  });

  it('labels each cell with its column header for the stacked phone layout', () => {
    render(<ComparisonTable />);

    const cells = screen.getAllByRole('cell');
    expect(cells[0]).toHaveAttribute('data-label', COMPARISON.columns[1]);
    expect(cells[1]).toHaveAttribute('data-label', COMPARISON.columns[2]);
  });
});
