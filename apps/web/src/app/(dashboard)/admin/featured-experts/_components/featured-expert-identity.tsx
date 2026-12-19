'use client';

import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';
import { deriveInitials } from '@/lib/format/initials';

interface ExpertAvatarProps {
  name: string;
  avatarUrl: string | null;
  className?: string;
}

/** The expert's photo, or their initials when they have none. Decorative: the name sits beside it. */
export function ExpertAvatar({
  name,
  avatarUrl,
  className,
}: Readonly<ExpertAvatarProps>): React.JSX.Element {
  return (
    <Avatar aria-hidden="true" className={cn('size-9', className)}>
      {avatarUrl !== null && <AvatarImage src={avatarUrl} alt="" />}
      <AvatarFallback className="bg-muted text-muted-foreground text-xs font-semibold">
        {deriveInitials(name)}
      </AvatarFallback>
    </Avatar>
  );
}

interface ExpertBadgesProps {
  countryCode: string | null;
  avatarUrl: string | null;
}

/** The country badge, and a "No photo" warning because featuring puts the photo on the home page. */
export function ExpertBadges({
  countryCode,
  avatarUrl,
}: Readonly<ExpertBadgesProps>): React.JSX.Element {
  return (
    <>
      {countryCode !== null && <Badge variant="outline">{countryCode}</Badge>}
      {avatarUrl === null && <Badge variant="warning">No photo</Badge>}
    </>
  );
}
