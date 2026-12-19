'use client';

import { useCallback, useId, useState } from 'react';
import type { MarketingPage } from '@/lib/analytics';
import { useMarketingPageTracking } from '@/components/marketing/use-marketing-page-tracking';

export interface FaqItem {
  readonly question: string;
  readonly answer: string;
}

interface FaqAccordionProps {
  readonly page: MarketingPage;
  readonly items: readonly FaqItem[];
}

/**
 * BAL-716 — the FAQ accordion shared by How it works and Pricing. Index 0 starts open, at most one
 * item is open at a time, and clicking the open item closes it (so all items can be closed).
 * Each question is a `<button aria-expanded aria-controls>` inside an `<h3>`; each answer is a
 * `<div hidden>` that stays in the DOM, so `aria-controls` always resolves and crawlers read every
 * answer. Every click reports `marketing_page_faq_toggled`.
 */
export function FaqAccordion({ page, items }: Readonly<FaqAccordionProps>): React.JSX.Element {
  const baseId = useId();
  const [openIndex, setOpenIndex] = useState<number | null>(0);
  const tracking = useMarketingPageTracking(page);

  const toggle = useCallback(
    (index: number) => {
      const expanded = openIndex !== index;
      setOpenIndex(expanded ? index : null);
      tracking.faqToggled(index, expanded);
    },
    [openIndex, tracking]
  );

  return (
    <div className="mk4-faq">
      {items.map((item, index) => {
        const open = openIndex === index;
        const panelId = `${baseId}-a${index}`;
        return (
          <div key={item.question} className="mk4-faq-item" data-open={open}>
            <h3 className="mk4-faq-heading">
              <button
                type="button"
                className="mk4-faq-q"
                aria-expanded={open}
                aria-controls={panelId}
                onClick={() => {
                  toggle(index);
                }}
              >
                <span>{item.question}</span>
                <span className="mk4-faq-icon" aria-hidden="true">
                  {open ? '−' : '+'}
                </span>
              </button>
            </h3>
            <div id={panelId} className="mk4-faq-a" hidden={!open}>
              {item.answer}
            </div>
          </div>
        );
      })}
    </div>
  );
}
