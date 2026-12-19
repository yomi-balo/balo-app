'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import * as Sentry from '@sentry/nextjs';
import { Check } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Command, CommandInput, CommandItem, CommandList } from '@/components/ui/command';
import { cn } from '@/lib/utils';
import { FEATURED_EXPERT_POOL_MAX } from '@balo/shared/marketing';
import { searchHomeFeaturingCandidatesAction } from '../_actions/search-home-featuring-candidates';
import type { FeaturedExpertDto, FeaturingSearchResultDto } from '../_lib/featured-experts-types';
import { ExpertAvatar, ExpertBadges } from './featured-expert-identity';

const DEBOUNCE_MS = 200;
const SEARCH_UNEXPECTED_ERROR = "Search isn't working right now. Try again in a moment.";
const FULL_NOTE = `${FEATURED_EXPERT_POOL_MAX} of ${FEATURED_EXPERT_POOL_MAX} featured, which is the most the home page draws from. Remove someone to add another.`;
const FULL_NOTE_ID = 'featured-search-full-note';

type SearchStatus = 'idle' | 'loading' | 'ready' | 'error';

interface FeaturedExpertSearchProps {
  featuredIds: ReadonlySet<string>;
  full: boolean;
  pendingIds: ReadonlySet<string>;
  onAdd: (expert: FeaturedExpertDto) => void;
  onRemove: (expert: FeaturedExpertDto) => void;
}

interface HighlightProps {
  text: string;
  query: string;
}

/** Marks the first case-insensitive occurrence of the query in `text`. */
function Highlight({ text, query }: Readonly<HighlightProps>): React.JSX.Element {
  const index = query === '' ? -1 : text.toLowerCase().indexOf(query.toLowerCase());
  if (index < 0) return <>{text}</>;
  const end = index + query.length;
  return (
    <>
      {text.slice(0, index)}
      <mark className="bg-warning/25 rounded-sm text-inherit">{text.slice(index, end)}</mark>
      {text.slice(end)}
    </>
  );
}

function toExpert(result: FeaturingSearchResultDto): FeaturedExpertDto {
  return { ...result, isPublic: true };
}

/**
 * Search-to-add combobox. Results come from a debounced staff Server Action; whether a result
 * reads Add or Remove depends only on the live featured set the parent passes in.
 */
export function FeaturedExpertSearch({
  featuredIds,
  full,
  pendingIds,
  onAdd,
  onRemove,
}: Readonly<FeaturedExpertSearchProps>): React.JSX.Element {
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [status, setStatus] = useState<SearchStatus>('idle');
  const [results, setResults] = useState<readonly FeaturingSearchResultDto[]>([]);
  const [errorMessage, setErrorMessage] = useState('');
  const [activeValue, setActiveValue] = useState('');
  const seqRef = useRef(0);

  const trimmed = query.trim();
  const activeId = results.some((result) => result.expertProfileId === activeValue)
    ? activeValue
    : (results[0]?.expertProfileId ?? '');

  useEffect(() => {
    seqRef.current += 1;
    const seq = seqRef.current;
    if (trimmed === '') return undefined;

    const timer = setTimeout(() => {
      const isCurrent = (): boolean => seq === seqRef.current;
      searchHomeFeaturingCandidatesAction({ query: trimmed })
        .then((result) => {
          if (!isCurrent()) return;
          if (result.success) {
            setResults(result.results);
            setStatus('ready');
          } else {
            setResults([]);
            setErrorMessage(result.error);
            setStatus('error');
          }
        })
        .catch((error: unknown) => {
          Sentry.captureException(error);
          if (!isCurrent()) return;
          setResults([]);
          setErrorMessage(SEARCH_UNEXPECTED_ERROR);
          setStatus('error');
        });
    }, DEBOUNCE_MS);

    return () => clearTimeout(timer);
  }, [trimmed]);

  const changeQuery = useCallback(
    (value: string): void => {
      setQuery(value);
      setOpen(true);
      const next = value.trim();
      if (next === '') {
        setResults([]);
        setStatus('idle');
      } else if (next !== trimmed) {
        // The fetch effect only re-runs when the trimmed query changes, so only then is a load coming.
        setStatus('loading');
      }
    },
    [trimmed]
  );

  const handleKeyDown = useCallback(
    (event: React.KeyboardEvent<HTMLInputElement>): void => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      if (query === '') {
        setOpen(false);
      } else {
        changeQuery('');
      }
    },
    [query, changeQuery]
  );

  const select = useCallback(
    (result: FeaturingSearchResultDto): void => {
      if (pendingIds.has(result.expertProfileId)) return;
      if (featuredIds.has(result.expertProfileId)) {
        onRemove(toExpert(result));
      } else if (!full) {
        onAdd(toExpert(result));
      }
    },
    [featuredIds, full, onAdd, onRemove, pendingIds]
  );

  const showNoMatch = status === 'ready' && results.length === 0;
  const showSearching = status === 'loading' && results.length === 0;
  const listOpen = open && trimmed !== '';

  return (
    <div className="relative mb-4">
      <Command
        shouldFilter={false}
        label="Search approved experts to feature"
        value={activeId}
        onValueChange={setActiveValue}
        className="**:data-[slot=command-input-wrapper]:bg-card [&:focus-within_[data-slot=command-input-wrapper]]:border-ring [&:focus-within_[data-slot=command-input-wrapper]]:ring-ring/30 h-auto overflow-visible bg-transparent **:data-[slot=command-input-wrapper]:h-10 **:data-[slot=command-input-wrapper]:rounded-lg **:data-[slot=command-input-wrapper]:border **:data-[slot=command-input-wrapper]:transition-shadow [&:focus-within_[data-slot=command-input-wrapper]]:ring-[3px]"
      >
        <CommandInput
          value={query}
          onValueChange={changeQuery}
          onFocus={() => setOpen(true)}
          onBlur={() => setOpen(false)}
          onKeyDown={handleKeyDown}
          placeholder="Search approved experts by name or headline"
          maxLength={80}
        />
        {/* ⚠ ALWAYS MOUNTED: cmdk's input always carries aria-expanded="true" and an aria-controls
            pointing at the list, so the list must stay in the DOM while the panel is hidden or the
            input references an element that does not exist. A portalled popover unmounts it. */}
        <div
          hidden={!listOpen}
          onMouseDown={(event) => event.preventDefault()}
          className="border-border bg-popover absolute inset-x-0 top-full z-50 mt-1.5 rounded-xl border p-1 shadow-lg"
        >
          {full && (
            <p
              id={FULL_NOTE_ID}
              role="note"
              className="border-warning/30 bg-warning/10 text-warning-strong m-1 rounded-lg border px-2.5 py-2 text-[13px]"
            >
              {FULL_NOTE}
            </p>
          )}
          {showSearching && (
            <p role="status" className="text-muted-foreground px-3 py-2.5 text-[13px]">
              Searching…
            </p>
          )}
          {status === 'error' && (
            <p role="alert" className="text-destructive px-3 py-2.5 text-[13px]">
              {errorMessage}
            </p>
          )}
          {showNoMatch && (
            <p role="status" className="text-muted-foreground px-3 py-2.5 text-[13px]">
              No approved expert matches “{trimmed}”. Experts appear here once they are approved and
              visible in search.
            </p>
          )}
          <CommandList
            label="Matching experts"
            className="max-h-[380px]"
            aria-busy={status === 'loading'}
          >
            {results.map((result) => {
              const featured = featuredIds.has(result.expertProfileId);
              const addBlocked = full && !featured;
              const pending = pendingIds.has(result.expertProfileId);
              return (
                <CommandItem
                  key={result.expertProfileId}
                  value={result.expertProfileId}
                  aria-label={
                    featured
                      ? `Remove ${result.name} from the home page`
                      : `Add ${result.name} to the home page`
                  }
                  aria-busy={pending}
                  disabled={addBlocked || pending}
                  aria-describedby={addBlocked ? FULL_NOTE_ID : undefined}
                  onSelect={() => select(result)}
                  className="gap-3 rounded-lg px-2.5 py-2"
                >
                  <ExpertAvatar
                    name={result.name}
                    avatarUrl={result.avatarUrl}
                    className="size-8"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-foreground text-sm font-medium">
                        <Highlight text={result.name} query={trimmed} />
                      </span>
                      <ExpertBadges countryCode={result.countryCode} avatarUrl={result.avatarUrl} />
                      {featured && (
                        <span className="text-success-strong inline-flex items-center gap-1 text-xs font-medium">
                          <Check className="size-3.5" aria-hidden="true" />
                          Featured
                        </span>
                      )}
                    </div>
                    {result.headline !== null && (
                      <p className="text-muted-foreground truncate text-[13px]">
                        <Highlight text={result.headline} query={trimmed} />
                      </p>
                    )}
                  </div>
                  {featured ? (
                    <span
                      aria-hidden="true"
                      className="text-muted-foreground rounded-lg px-2 py-1.5 text-[13px] font-medium"
                    >
                      Remove
                    </span>
                  ) : (
                    <Badge
                      variant="outline"
                      aria-hidden="true"
                      className={cn(
                        'rounded-lg px-3 py-1.5 text-[13px]',
                        addBlocked && 'text-muted-foreground bg-muted/50'
                      )}
                    >
                      + Add
                    </Badge>
                  )}
                </CommandItem>
              );
            })}
          </CommandList>
        </div>
      </Command>
    </div>
  );
}
