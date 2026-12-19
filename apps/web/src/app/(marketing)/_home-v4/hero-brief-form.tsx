'use client';

import { useCallback, useId, useState } from 'react';
import { ArrowRight } from 'lucide-react';
import { useMarketingHomeTracking } from '@/components/marketing/use-marketing-home-tracking';
import { seedFromHeroQuery } from '@/lib/marketing/project-intent';
import { prefetchHomeProjectPanel } from '../_home/use-home-project-panel';
import { HERO_COPY } from './copy';
import { useHomePanel } from '../_shared/home-panel-provider';

/**
 * BAL-715 — the v4 hero's brief form. A plain `<form action="/experts" method="get">` so it
 * still searches without JavaScript; with JS, submit is intercepted and the query seeds the
 * shared project panel instead (`seedFromHeroQuery`, the same rule the v3 hero uses).
 *
 * ⚠ PRIVACY: the event carries `query_length` only, never the text.
 */
export function HeroBriefForm(): React.JSX.Element {
  const inputId = useId();
  const [query, setQuery] = useState('');
  const { open, isLoggedIn } = useHomePanel();
  const tracking = useMarketingHomeTracking('v4');

  const handleChange = useCallback((event: React.ChangeEvent<HTMLInputElement>) => {
    setQuery(event.target.value);
  }, []);

  const handleSubmit = useCallback(
    (event: React.FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      const { seed, seededInto } = seedFromHeroQuery(query, []);
      tracking.heroProjectCtaClicked(query, 0, isLoggedIn, seededInto, 'submit');
      open(seed);
    },
    [query, tracking, isLoggedIn, open]
  );

  return (
    <form className="mk4-brief" action="/experts" method="get" onSubmit={handleSubmit}>
      <label className="mk4-brief-label" htmlFor={inputId}>
        {HERO_COPY.formLabel}
      </label>
      <div className="mk4-brief-box">
        <input
          id={inputId}
          className="mk4-brief-input"
          type="text"
          name="q"
          value={query}
          placeholder={HERO_COPY.placeholder}
          autoComplete="off"
          onChange={handleChange}
          onFocus={prefetchHomeProjectPanel}
        />
        <button type="submit" className="mk4-btn mk4-btn-primary">
          {HERO_COPY.submit}
          <ArrowRight size={16} aria-hidden="true" />
        </button>
      </div>
    </form>
  );
}
