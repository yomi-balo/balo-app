import { SUGGESTIONS_EMPTY, SUGGESTIONS_TITLE, SUGGESTIONS_WAITING } from '../_lib/starter-copy';
import type { SuggestionDto } from '../_lib/starters-admin-types';
import type { StarterActions } from './starter-actions';
import { SuggestionCard } from './suggestion-card';

interface SuggestionsSectionProps {
  suggestions: readonly SuggestionDto[];
  canManage: boolean;
  busy: boolean;
  actions: StarterActions;
}

/** Starters the matching model proposed. Clients never see one until staff approve it. */
export function SuggestionsSection({
  suggestions,
  canManage,
  busy,
  actions,
}: Readonly<SuggestionsSectionProps>): React.JSX.Element {
  return (
    <section className="flex flex-col gap-4" aria-labelledby="starters-suggestions">
      <div className="flex flex-col gap-1">
        <h2 id="starters-suggestions" className="text-foreground text-lg font-semibold">
          {SUGGESTIONS_TITLE}
        </h2>
        <p className="text-muted-foreground text-sm">
          {suggestions.length > 0 ? SUGGESTIONS_WAITING : SUGGESTIONS_EMPTY}
        </p>
      </div>
      {suggestions.map((suggestion) => (
        <SuggestionCard
          key={suggestion.id}
          suggestion={suggestion}
          canManage={canManage}
          busy={busy}
          actions={actions}
        />
      ))}
    </section>
  );
}
