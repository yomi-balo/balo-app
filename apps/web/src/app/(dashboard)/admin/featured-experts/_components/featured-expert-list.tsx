'use client';

import Link from 'next/link';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { UserPlus } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { SectionEmpty } from '@/components/balo/section/section-states';
import { cn } from '@/lib/utils';
import type { FeaturedExpertDto } from '../_lib/featured-experts-types';
import { ExpertAvatar, ExpertBadges } from './featured-expert-identity';

const EMPTY_BODY = 'Until you add someone, the home page invites visitors to browse every expert.';
const NOT_PUBLIC_LINE =
  'Not shown on the home page. They come back on their own if they become public again.';

interface FeaturedExpertListProps {
  featured: readonly FeaturedExpertDto[];
  canManage: boolean;
  pendingIds: ReadonlySet<string>;
  onRemove: (expert: FeaturedExpertDto) => void;
}

/** The featured experts, newest first, each with a quiet Remove when the viewer can manage. */
export function FeaturedExpertList({
  featured,
  canManage,
  pendingIds,
  onRemove,
}: Readonly<FeaturedExpertListProps>): React.JSX.Element {
  const reduceMotion = useReducedMotion();

  if (featured.length === 0) {
    return (
      <SectionEmpty
        icon={UserPlus}
        title="No one is featured yet"
        body={canManage ? `${EMPTY_BODY} Search above to add the first.` : EMPTY_BODY}
      />
    );
  }

  return (
    <ul aria-label="Featured experts" className="divide-border divide-y">
      <AnimatePresence initial={false}>
        {featured.map((expert) => {
          const pending = pendingIds.has(expert.expertProfileId);
          return (
            <motion.li
              key={expert.expertProfileId}
              initial={reduceMotion ? false : { opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: reduceMotion ? 0 : 0.2 }}
              aria-busy={pending}
              className="flex items-center gap-3.5 py-3.5"
            >
              <ExpertAvatar
                name={expert.name}
                avatarUrl={expert.avatarUrl}
                className={cn(!expert.isPublic && 'opacity-60')}
              />
              <div className={cn('min-w-0 flex-1', !expert.isPublic && 'opacity-60')}>
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-foreground text-sm font-medium">{expert.name}</span>
                  <ExpertBadges countryCode={expert.countryCode} avatarUrl={expert.avatarUrl} />
                  {!expert.isPublic && <Badge variant="secondary">Not public right now</Badge>}
                </div>
                {expert.isPublic ? (
                  expert.headline !== null && (
                    <p className="text-muted-foreground truncate text-[13px]">{expert.headline}</p>
                  )
                ) : (
                  <p className="text-muted-foreground text-[13px]">{NOT_PUBLIC_LINE}</p>
                )}
              </div>
              {expert.isPublic && (
                <Link
                  href={`/experts/${expert.username}`}
                  className="text-primary focus-visible:ring-ring -my-2 rounded-sm py-2 text-xs font-medium whitespace-nowrap focus-visible:ring-2"
                  target="_blank"
                  rel="noreferrer"
                >
                  View profile
                </Link>
              )}
              {canManage && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="text-muted-foreground"
                  disabled={pending}
                  aria-label={`Remove ${expert.name} from the home page`}
                  onClick={() => onRemove(expert)}
                >
                  Remove
                </Button>
              )}
            </motion.li>
          );
        })}
      </AnimatePresence>
    </ul>
  );
}
