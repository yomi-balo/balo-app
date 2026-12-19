'use client';

import { useCallback, useRef } from 'react';
import { CONTACT_TOPICS, CONTACT_TOPIC_LABELS, type ContactTopic } from '@balo/shared/contact';
import { cn } from '@/lib/utils';
import { FORM_COPY } from './copy';

interface TopicRadioGroupProps {
  readonly value: ContactTopic;
  readonly onChange: (topic: ContactTopic) => void;
}

const LABEL_ID = 'contact-topic-label';

/**
 * BAL-717 — "What's this about?" as an ARIA radiogroup of pills. Roving `tabIndex` (the selected
 * pill is the one tab stop) and arrow keys that move AND select, wrapping at the ends — the same
 * shape as the expert calendar's view switcher. The key handler sits on each radio, not on the
 * container: focus is always on a radio when a key is pressed.
 */
export function TopicRadioGroup({
  value,
  onChange,
}: Readonly<TopicRadioGroupProps>): React.JSX.Element {
  const containerRef = useRef<HTMLDivElement>(null);

  const focusOption = useCallback((index: number) => {
    containerRef.current?.querySelectorAll<HTMLButtonElement>('[role="radio"]')[index]?.focus();
  }, []);

  const handleKeyDown = useCallback(
    (event: React.KeyboardEvent<HTMLButtonElement>) => {
      const current = CONTACT_TOPICS.indexOf(value);
      let nextIndex: number | null = null;
      if (event.key === 'ArrowRight' || event.key === 'ArrowDown') {
        nextIndex = (current + 1) % CONTACT_TOPICS.length;
      } else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') {
        nextIndex = (current - 1 + CONTACT_TOPICS.length) % CONTACT_TOPICS.length;
      }
      if (nextIndex === null) return;
      const next = CONTACT_TOPICS[nextIndex];
      if (next === undefined) return;
      event.preventDefault();
      onChange(next);
      focusOption(nextIndex);
    },
    [value, onChange, focusOption]
  );

  return (
    <div className="mk4-ct-topics">
      <span id={LABEL_ID} className="mk4-ct-label">
        {FORM_COPY.topicLabel}
      </span>
      <div ref={containerRef} role="radiogroup" aria-labelledby={LABEL_ID} className="mk4-ct-pills">
        {CONTACT_TOPICS.map((topic) => {
          const selected = topic === value;
          return (
            <button
              key={topic}
              type="button"
              role="radio"
              aria-checked={selected}
              tabIndex={selected ? 0 : -1}
              onClick={() => onChange(topic)}
              onKeyDown={handleKeyDown}
              className={cn('mk4-ct-pill', selected && 'mk4-ct-pill--on')}
            >
              {CONTACT_TOPIC_LABELS[topic]}
            </button>
          );
        })}
      </div>
    </div>
  );
}
