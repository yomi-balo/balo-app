'use client';

import { useCallback, useEffect, useRef, useState, useTransition } from 'react';
import type { ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { Search, Users } from 'lucide-react';
import { CAPABILITIES } from '@balo/shared/authz';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { track, PARTY_MEMBERS_EVENTS } from '@/lib/analytics';
import type { TeamMemberView, TeamMembersDto } from '@/lib/team-members/types';
import {
  SectionCard,
  SectionEmpty,
  SectionError,
  SectionSkeleton,
} from '../section/section-states';
import { CopySignupLink } from './copy-signup-link';
import { MemberRow } from './member-row';
import {
  CARD_TITLE,
  askLine,
  bringTeamBody,
  cardDescription,
  joinLine,
  joinedLines,
  joiningByDomainIsOn,
  pickVisible,
  sortMembers,
} from './members-format';
import { memberRowPolicy } from './row-policy';
import { useMemberRoles } from './use-member-roles';

interface MembersSectionProps {
  dto: TeamMembersDto;
  /** Header pill, e.g. "2 waiting" — supplied by the company surface for managers. */
  headerPill?: string;
  /** Rendered above the list (the company "Waiting to join" band). */
  waitingBand?: ReactNode;
  /** Rendered under the list (the company "Resolved requests" disclosure). */
  footerDisclosure?: ReactNode;
}

type ReadyDto = TeamMembersDto & { members: TeamMemberView[] };

function canManage(dto: TeamMembersDto): boolean {
  return dto.viewer.capabilities.includes(CAPABILITIES.MANAGE_MEMBERS);
}

function HeaderMeta({
  count,
  pill,
}: Readonly<{ count: number | null; pill: string | undefined }>): React.JSX.Element {
  return (
    <div className="flex flex-none items-center gap-2">
      {count !== null && (
        <span className="text-muted-foreground text-[13px] font-medium">{count}</span>
      )}
      {pill && (
        <span className="bg-primary/10 text-primary rounded-full px-2.5 py-0.5 text-xs font-bold">
          {pill}
        </span>
      )}
    </div>
  );
}

function MembersFooter({
  dto,
  sorted,
}: Readonly<{ dto: ReadyDto; sorted: readonly TeamMemberView[] }>): React.JSX.Element {
  if (!canManage(dto)) {
    return (
      <div className="border-border text-muted-foreground mt-4 border-t pt-4 text-[13px] leading-relaxed">
        Owners and admins manage the team. {askLine(sorted)}
      </div>
    );
  }
  const showCopy = dto.primaryDomain !== null && joiningByDomainIsOn(dto.party, dto.joinMode);
  return (
    <div className="border-border mt-4 flex flex-wrap items-center justify-between gap-3 border-t pt-4">
      <p className="text-muted-foreground max-w-prose text-[13px] leading-relaxed">
        {joinLine(dto.party, dto.joinMode, dto.primaryDomain).map((segment) =>
          segment.strong ? (
            <strong key={segment.text} className="text-foreground">
              {segment.text}
            </strong>
          ) : (
            <span key={segment.text}>{segment.text}</span>
          )
        )}
      </p>
      {showCopy && <CopySignupLink />}
    </div>
  );
}

function SoloInvitation({ dto }: Readonly<{ dto: ReadyDto }>): React.JSX.Element {
  return (
    <SectionEmpty
      icon={Users}
      title="Bring your team in"
      body={bringTeamBody(dto.party, dto.primaryDomain, dto.joinMode)}
    >
      {dto.primaryDomain !== null && joiningByDomainIsOn(dto.party, dto.joinMode) && (
        <CopySignupLink variant="outline" />
      )}
    </SectionEmpty>
  );
}

function MemberFilter({
  query,
  onChange,
}: Readonly<{ query: string; onChange: (value: string) => void }>): React.JSX.Element {
  const handleChange = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => onChange(event.target.value),
    [onChange]
  );
  return (
    <div className="relative mb-2">
      <Search
        className="text-muted-foreground pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2"
        aria-hidden="true"
      />
      <Input
        type="search"
        value={query}
        onChange={handleChange}
        placeholder="Find someone by name or email"
        aria-label="Find a member"
        className="pl-9"
      />
    </div>
  );
}

function MembersList({
  dto,
  sorted,
}: Readonly<{ dto: ReadyDto; sorted: readonly TeamMemberView[] }>): React.JSX.Element {
  const [query, setQuery] = useState('');
  const [showAll, setShowAll] = useState(false);
  const { roleOf, isBusy, change } = useMemberRoles(dto);
  const { visible, long, searching, noMatch } = pickVisible(sorted, query, showAll);
  const lines = joinedLines(visible, dto.partyName);
  const toggleShowAll = useCallback(() => setShowAll((value) => !value), []);

  return (
    <>
      {long && <MemberFilter query={query} onChange={setQuery} />}
      <ul className="divide-border divide-y">
        {visible.map((member, index) => (
          <li key={member.userId}>
            <MemberRow
              party={dto.party}
              member={member}
              role={roleOf(member)}
              isViewer={member.userId === dto.viewer.userId}
              joined={lines[index] ?? { lead: 'Joined', iso: member.origin.at.toISOString() }}
              policy={memberRowPolicy({
                party: dto.party,
                viewer: dto.viewer,
                member: { userId: member.userId, role: roleOf(member) },
              })}
              busy={isBusy(member.userId)}
              onRoleChange={change}
            />
          </li>
        ))}
      </ul>
      {noMatch && (
        <p className="text-muted-foreground py-4 text-sm">
          We couldn&rsquo;t find anyone matching &ldquo;{query.trim()}&rdquo;. Try a name or an
          email.
        </p>
      )}
      {long && !searching && (
        <div className="mt-2 flex justify-center">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={toggleShowAll}
            aria-expanded={showAll}
            className="min-h-11 sm:min-h-8"
          >
            {showAll ? 'Show fewer' : `Show all ${sorted.length} members`}
          </Button>
        </div>
      )}
    </>
  );
}

function MembersReady({
  dto,
  headerPill,
  waitingBand,
  footerDisclosure,
}: Readonly<MembersSectionProps & { dto: ReadyDto }>): React.JSX.Element {
  const sorted = sortMembers(dto.members);
  const tracked = useRef(false);
  const memberCount = dto.members.length;
  const manages = canManage(dto);

  useEffect(() => {
    if (tracked.current) return;
    tracked.current = true;
    track(PARTY_MEMBERS_EVENTS.LIST_VIEWED, {
      party_type: dto.party,
      member_count: memberCount,
      can_manage: manages,
    });
  }, [dto.party, memberCount, manages]);

  return (
    <SectionCard
      title={CARD_TITLE}
      description={cardDescription(dto.party, dto.partyName)}
      headerRight={<HeaderMeta count={memberCount} pill={headerPill} />}
    >
      {waitingBand}
      <MembersList dto={dto} sorted={sorted} />
      {memberCount === 1 && <SoloInvitation dto={dto} />}
      {footerDisclosure}
      {memberCount > 1 && <MembersFooter dto={dto} sorted={sorted} />}
    </SectionCard>
  );
}

/**
 * The members read failed: only the list is replaced by the error and retry. The waiting band,
 * the pill and the resolved history come from reads that succeeded, so they still render.
 */
function MembersUnavailable({
  dto,
  headerPill,
  waitingBand,
  footerDisclosure,
}: Readonly<MembersSectionProps>): React.JSX.Element {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const handleRetry = useCallback(
    () => startTransition(() => router.refresh()),
    [router, startTransition]
  );
  return (
    <SectionCard
      title={CARD_TITLE}
      description={cardDescription(dto.party, dto.partyName)}
      headerRight={headerPill ? <HeaderMeta count={null} pill={headerPill} /> : undefined}
    >
      {waitingBand}
      {pending ? <SectionSkeleton /> : <SectionError label="your team" onRetry={handleRetry} />}
      {footerDisclosure}
    </SectionCard>
  );
}

/**
 * The Members card shared by the company Team page and the agency Team tab (BAL-684). Every
 * live member sees the list; viewers who can manage members get a per-row role menu. Four
 * states: loading is the route's `loading.tsx` skeleton and the retry transition, empty is
 * the "Bring your team in" invitation, error is a contained retry, success is the list.
 */
export function MembersSection({
  dto,
  headerPill,
  waitingBand,
  footerDisclosure,
}: Readonly<MembersSectionProps>): React.JSX.Element {
  if (dto.members === null) {
    return (
      <MembersUnavailable
        dto={dto}
        headerPill={headerPill}
        waitingBand={waitingBand}
        footerDisclosure={footerDisclosure}
      />
    );
  }
  return (
    <MembersReady
      dto={{ ...dto, members: dto.members }}
      headerPill={headerPill}
      waitingBand={waitingBand}
      footerDisclosure={footerDisclosure}
    />
  );
}
