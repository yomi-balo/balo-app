import { describe, expect, it, vi } from 'vitest';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import type { ContactTopic } from '@balo/shared/contact';
import { render, screen } from '@/test/utils';
import { TopicRadioGroup } from './topic-radio-group';

function Harness({
  onChange,
}: Readonly<{ onChange: (topic: ContactTopic) => void }>): React.JSX.Element {
  const [value, setValue] = useState<ContactTopic>('help');
  return (
    <TopicRadioGroup
      value={value}
      onChange={(topic) => {
        setValue(topic);
        onChange(topic);
      }}
    />
  );
}

describe('TopicRadioGroup', () => {
  it('is a labelled radiogroup with the first topic checked and one tab stop', () => {
    render(<Harness onChange={vi.fn()} />);

    const group = screen.getByRole('radiogroup', { name: 'What’s this about?' });
    const radios = screen.getAllByRole('radio');
    expect(group).toBeInTheDocument();
    expect(radios.map((radio) => radio.textContent)).toEqual([
      'Getting Salesforce help',
      'I’m a Salesforce AE',
      'Joining as an expert',
      'Something else',
    ]);
    expect(radios.map((radio) => radio.getAttribute('aria-checked'))).toEqual([
      'true',
      'false',
      'false',
      'false',
    ]);
    expect(radios.map((radio) => radio.getAttribute('tabindex'))).toEqual(['0', '-1', '-1', '-1']);
  });

  it('selects a pill on click', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<Harness onChange={onChange} />);

    await user.click(screen.getByRole('radio', { name: 'Something else' }));

    expect(onChange).toHaveBeenCalledWith('other');
    expect(screen.getByRole('radio', { name: 'Something else' })).toBeChecked();
  });

  it.each([
    ['{ArrowRight}', 'I’m a Salesforce AE'],
    ['{ArrowDown}', 'I’m a Salesforce AE'],
    ['{ArrowLeft}', 'Something else'],
    ['{ArrowUp}', 'Something else'],
  ])('%s moves focus and selection, wrapping at the ends', async (key, expected) => {
    const user = userEvent.setup();
    render(<Harness onChange={vi.fn()} />);

    screen.getByRole('radio', { name: 'Getting Salesforce help' }).focus();
    await user.keyboard(key);

    const next = screen.getByRole('radio', { name: expected });
    expect(next).toBeChecked();
    expect(next).toHaveFocus();
  });

  it('ignores other keys', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<Harness onChange={onChange} />);

    screen.getByRole('radio', { name: 'Getting Salesforce help' }).focus();
    await user.keyboard('a');

    expect(onChange).not.toHaveBeenCalled();
  });
});
