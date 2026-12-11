'use client';

import { useCallback, useEffect, useMemo, useRef, useState, useTransition } from 'react';
import type { ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { Search, UserPlus, Users } from 'lucide-react';
import { CAPABILITIES } from '@balo/shared/authz';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { track, PARTY_MEMBERS_EVENTS } from '@/lib/analytics';
import type {
  PartyInviteView,
  TeamInvitesDto,
  TeamMemberView,
  TeamMembersDto,
} from '@/lib/team-members/types';
import {
  SectionCard,
  SectionEmpty,
  SectionError,
  SectionSkeleton,
} from '../section/section-states';
import { CopySignupLink } from './copy-signup-link';
import { InviteComposer } from './invite-composer';
import { InviteRow } from './invite-row';
import { MemberRow } from './member-row';
import {
  type JoinedLine,
  CARD_TITLE,
  askLine,
  bringTeamBody,
  cardDescription,
  inviteLines,
  joinLine,
  joinedLines,
  joiningByDomainIsOn,
  pickVisible,
  sortMembers,
} from './members-format';
import { memberRowPolicy } from './row-policy';
import { useMemberRoles } from './use-member-roles';
import { usePartyInvites } from './use-party-invites';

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

/** The members, the team's invite settings and the people already invited, as the composer reads them. */
interface ComposerContext {
  dto: ReadyDto;
  invites: TeamInvitesDto;
  waiting: readonly PartyInviteView[] | null;
}

interface MembersComposerProps extends ComposerContext {
  bare?: boolean;
  autoFocus?: boolean;
  onCancel?: () => void;
  onSent: () => void;
}

function MembersComposer({
  dto,
  invites,
  waiting,
  bare,
  autoFocus,
  onCancel,
  onSent,
}: Readonly<MembersComposerProps>): React.JSX.Element {
  const people = useMemo(
    () => dto.members.map(({ email, name }) => ({ email, name })),
    [dto.members]
  );
  const waitingEmails = useMemo(() => (waiting ?? []).map((invite) => invite.email), [waiting]);
  return (
    <InviteComposer
      party={dto.party}
      partyName={dto.partyName}
      partyId={dto.partyId}
      joinMode={dto.joinMode}
      domains={invites.domains}
      members={people}
      waitingEmails={waitingEmails}
      bare={bare}
      autoFocus={autoFocus}
      onCancel={onCancel}
      onSent={onSent}
    />
  );
}

function HeaderRight({
  count,
  pill,
  onInvite,
  inviteRef,
}: Readonly<{
  count: number;
  pill: string | undefined;
  onInvite: (() => void) | undefined;
  inviteRef: React.Ref<HTMLButtonElement>;
}>): React.JSX.Element {
  return (
    <div className="flex flex-none items-center gap-3">
      <HeaderMeta count={count} pill={pill} />
      {onInvite && (
        <Button
          ref={inviteRef}
          type="button"
          size="sm"
          onClick={onInvite}
          className="min-h-11 sm:min-h-8"
        >
          <UserPlus aria-hidden="true" />
          Invite
        </Button>
      )}
    </div>
  );
}

function MembersFooter({
  dto,
  sorted,
  invitesOn,
}: Readonly<{
  dto: ReadyDto;
  sorted: readonly TeamMemberView[];
  invitesOn: boolean;
}>): React.JSX.Element {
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
        {joinLine(dto.party, dto.joinMode, dto.primaryDomain, invitesOn).map((segment) =>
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

/**
 * One member is never an empty state: it is an invitation. A manager who may invite gets the
 * field already open; the sign-up link stays only while joining by domain is on.
 */
function SoloInvitation({
  dto,
  invites,
  waiting,
  onSent,
}: Readonly<{
  dto: ReadyDto;
  invites: TeamInvitesDto | null;
  waiting: readonly PartyInviteView[] | null;
  onSent: () => void;
}>): React.JSX.Element {
  const invitesOn = invites !== null;
  const domain = dto.primaryDomain ?? invites?.domains[0] ?? null;
  const showLink = dto.primaryDomain !== null && joiningByDomainIsOn(dto.party, dto.joinMode);
  return (
    <SectionEmpty
      icon={Users}
      title="Bring your team in"
      body={bringTeamBody(dto.party, domain, dto.joinMode, invitesOn)}
    >
      {invites !== null && (
        <MembersComposer dto={dto} invites={invites} waiting={waiting} bare onSent={onSent} />
      )}
      {showLink && (
        <div className={invitesOn ? 'mt-3 flex justify-center' : undefined}>
          <CopySignupLink variant={invitesOn ? 'ghost' : 'outline'} />
        </div>
      )}
    </SectionEmpty>
  );
}

/** Still alone with invites out: the field stays open under the list until someone joins. */
function SoloWithInvites({
  dto,
  invites,
  waiting,
  onSent,
}: Readonly<ComposerContext & { onSent: () => void }>): React.JSX.Element {
  return (
    <div className="mt-2.5">
      <MembersComposer dto={dto} invites={invites} waiting={waiting} onSent={onSent} />
    </div>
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

/** What the list needs to draw the waiting invites; `enabled` is false for a viewer who cannot invite. */
interface InviteControls {
  enabled: boolean;
  /** Null when the read failed (or the viewer has no invite controls). */
  waiting: PartyInviteView[] | null;
  isBusy: (inviteId: string) => boolean;
  resend: (invite: PartyInviteView) => void;
  cancel: (invite: PartyInviteView) => void;
}

function InviteItems({
  invites,
  lines,
  controls,
}: Readonly<{
  invites: readonly PartyInviteView[];
  lines: readonly JoinedLine[];
  controls: InviteControls;
}>): React.JSX.Element {
  return (
    <>
      {invites.map((invite, index) => (
        <li key={invite.id}>
          <InviteRow
            invite={invite}
            line={lines[index] ?? { lead: 'Invited', iso: invite.sentAt.toISOString() }}
            busy={controls.isBusy(invite.id)}
            onResend={controls.resend}
            onCancel={controls.cancel}
          />
        </li>
      ))}
    </>
  );
}

function MembersList({
  dto,
  sorted,
  controls,
}: Readonly<{
  dto: ReadyDto;
  sorted: readonly TeamMemberView[];
  controls: InviteControls;
}>): React.JSX.Element {
  const [query, setQuery] = useState('');
  const [showAll, setShowAll] = useState(false);
  const { roleOf, isBusy, change } = useMemberRoles(dto);
  const { visible, long, searching, noMatch } = pickVisible(sorted, query, showAll);
  const seen = new Set<string>();
  const lines = joinedLines(visible, dto.partyName, seen);
  const showInvites = controls.enabled && !searching;
  const shownInvites = showInvites ? (controls.waiting ?? []) : [];
  const waitingLines = inviteLines(shownInvites, dto.partyName, seen);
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
        <InviteItems invites={shownInvites} lines={waitingLines} controls={controls} />
      </ul>
      {showInvites && controls.waiting === null && (
        <p className="text-muted-foreground border-border border-t py-3 text-[13px]">
          We couldn&rsquo;t load pending invites. Refresh to try again.
        </p>
      )}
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

/**
 * The invite controls for this viewer. `invites` is null when the viewer may not invite (or the
 * team may not); then there is no button, composer or row, whatever else is on the DTO.
 */
function useInviteControls(dto: TeamMembersDto): {
  invites: TeamInvitesDto | null;
  controls: InviteControls;
} {
  const invites = dto.invites ?? null;
  const { visible, isBusy, resend, cancel } = usePartyInvites(invites?.waiting ?? null);
  const controls = useMemo<InviteControls>(
    () => ({ enabled: invites !== null, waiting: visible, isBusy, resend, cancel }),
    [invites, visible, isBusy, resend, cancel]
  );
  return { invites, controls };
}

/** The panel the header's Invite button opens, above the list. */
function ComposerPanel({
  dto,
  invites,
  waiting,
  onClose,
}: Readonly<ComposerContext & { onClose: () => void }>): React.JSX.Element {
  return (
    <MembersComposer
      dto={dto}
      invites={invites}
      waiting={waiting}
      autoFocus
      onCancel={onClose}
      onSent={onClose}
    />
  );
}

/** The "just you" area under the list: the open invitation, or the composer when invites are out. */
function SoloArea({
  dto,
  invites,
  waiting,
}: Readonly<{
  dto: ReadyDto;
  invites: TeamInvitesDto | null;
  waiting: readonly PartyInviteView[] | null;
}>): React.JSX.Element {
  const noop = useCallback(() => undefined, []);
  if (invites !== null && (waiting?.length ?? 0) > 0) {
    return <SoloWithInvites dto={dto} invites={invites} waiting={waiting} onSent={noop} />;
  }
  return <SoloInvitation dto={dto} invites={invites} waiting={waiting} onSent={noop} />;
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
  const { invites, controls } = useInviteControls(dto);
  const [composing, setComposing] = useState(false);
  const openComposer = useCallback(() => setComposing(true), []);
  const inviteRef = useRef<HTMLButtonElement>(null);
  const restoreInviteFocus = useRef(false);
  const closeComposer = useCallback(() => {
    restoreInviteFocus.current = true;
    setComposing(false);
  }, []);
  const waitingCount = controls.waiting?.length ?? 0;
  const solo = memberCount === 1;
  const canCompose = invites !== null && memberCount > 1;

  useEffect(() => {
    if (composing || !restoreInviteFocus.current) return;
    restoreInviteFocus.current = false;
    inviteRef.current?.focus();
  }, [composing]);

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
      headerRight={
        <HeaderRight
          count={memberCount}
          pill={headerPill}
          onInvite={canCompose && !composing ? openComposer : undefined}
          inviteRef={inviteRef}
        />
      }
    >
      {waitingBand}
      {composing && invites !== null && memberCount > 1 && (
        <ComposerPanel
          dto={dto}
          invites={invites}
          waiting={controls.waiting}
          onClose={closeComposer}
        />
      )}
      <MembersList dto={dto} sorted={sorted} controls={controls} />
      {solo && <SoloArea dto={dto} invites={invites} waiting={controls.waiting} />}
      {footerDisclosure}
      {(memberCount > 1 || waitingCount > 0) && (
        <MembersFooter dto={dto} sorted={sorted} invitesOn={invites !== null} />
      )}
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
