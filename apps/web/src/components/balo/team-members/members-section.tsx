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
  isSoloTeam,
  joinLine,
  joinedLines,
  joiningByDomainIsOn,
  pickVisible,
  sortMembers,
} from './members-format';
import { DepartureConfirm } from './departure-confirm';
import { RemoveConfirm } from './remove-confirm';
import { canLeave, memberRowPolicy } from './row-policy';
import { useLeaveAgency } from './use-leave-agency';
import { useMemberRemoval } from './use-member-removal';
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
      surface="team"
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
 * The "just you" area under the list. One member is never an empty state: it is an invitation, so a
 * manager who may invite gets the field already open and the sign-up link stays only while joining
 * by domain is on. Once an invite is waiting the heading and link give way and the field stays
 * under the list until someone joins. The field sits in the same position either way, so it keeps
 * its focus when the first invite goes out.
 */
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
  const invitesOn = invites !== null;
  const hasWaiting = invitesOn && (waiting?.length ?? 0) > 0;
  const domain = dto.primaryDomain ?? invites?.domains[0] ?? null;
  const showLink =
    !hasWaiting && dto.primaryDomain !== null && joiningByDomainIsOn(dto.party, dto.joinMode);
  return (
    <>
      {!hasWaiting && (
        <SectionEmpty
          icon={Users}
          title="Bring your team in"
          body={bringTeamBody(dto.party, domain, dto.joinMode, invitesOn)}
        />
      )}
      {invites !== null && (
        <div className={hasWaiting ? 'mt-2.5' : 'px-4 pt-2'}>
          <MembersComposer
            dto={dto}
            invites={invites}
            waiting={waiting}
            bare={!hasWaiting}
            onSent={noop}
          />
        </div>
      )}
      {showLink && (
        <div className={invitesOn ? 'mt-3 flex justify-center px-4' : 'px-4 pt-2 text-center'}>
          <CopySignupLink variant={invitesOn ? 'ghost' : 'outline'} />
        </div>
      )}
    </>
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
  party,
  invites,
  lines,
  controls,
}: Readonly<{
  party: ReadyDto['party'];
  invites: readonly PartyInviteView[];
  lines: readonly JoinedLine[];
  controls: InviteControls;
}>): React.JSX.Element {
  return (
    <>
      {invites.map((invite, index) => (
        <li key={invite.id}>
          <InviteRow
            party={party}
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

/** The viewer's own "Leave {agency}" controls, as one row needs them. */
interface LeaveControls {
  confirming: boolean;
  leaving: boolean;
  onAsk: (member: TeamMemberView) => void;
  onKeep: () => void;
  onLeave: () => void;
}

interface MemberItemProps {
  dto: ReadyDto;
  member: TeamMemberView;
  role: string;
  joined: JoinedLine;
  busy: boolean;
  confirming: boolean;
  removing: boolean;
  focusRole: boolean;
  leave: LeaveControls;
  onRoleChange: (member: TeamMemberView, role: string) => void;
  onAskRemove: (member: TeamMemberView) => void;
  onKeep: () => void;
  onRemove: (member: TeamMemberView) => void;
}

/** Which departure confirm replaces this row, if any: an admin's removal wins over the viewer's own leave. */
function departureKind(
  agency: boolean,
  confirming: boolean,
  leaveConfirming: boolean
): 'remove' | 'leave' | null {
  if (agency && confirming) return 'remove';
  if (leaveConfirming) return 'leave';
  return null;
}

/** One list row: the member, or — while their removal or leave is being confirmed — the confirm in its place. */
function MemberItem({
  dto,
  member,
  role,
  joined,
  busy,
  confirming,
  removing,
  focusRole,
  leave,
  onRoleChange,
  onAskRemove,
  onKeep,
  onRemove,
}: Readonly<MemberItemProps>): React.JSX.Element {
  const handleRemove = useCallback(() => onRemove(member), [onRemove, member]);
  const mayLeave = canLeave({
    party: dto.party,
    viewer: dto.viewer,
    member: { userId: member.userId, role },
  });
  const kind = departureKind(dto.party === 'agency', confirming, mayLeave && leave.confirming);

  if (kind !== null) {
    return (
      <DepartureConfirm
        kind={kind}
        partyName={dto.partyName}
        member={member}
        retiresLogin={
          dto.loginRetiringUserIds ? dto.loginRetiringUserIds.includes(member.userId) : null
        }
        work={dto.liveWork ? (dto.liveWork[member.userId] ?? []) : null}
        busy={kind === 'remove' ? removing : leave.leaving}
        onKeep={kind === 'remove' ? onKeep : leave.onKeep}
        onConfirm={kind === 'remove' ? handleRemove : leave.onLeave}
      />
    );
  }
  if (confirming) {
    return (
      <RemoveConfirm
        name={member.name}
        partyName={dto.partyName}
        upcoming={dto.upcomingConsultations?.[member.userId] ?? 0}
        busy={removing}
        onKeep={onKeep}
        onRemove={handleRemove}
      />
    );
  }
  return (
    <MemberRow
      party={dto.party}
      partyName={dto.partyName}
      member={member}
      role={role}
      isViewer={member.userId === dto.viewer.userId}
      joined={joined}
      policy={memberRowPolicy({
        party: dto.party,
        viewer: dto.viewer,
        member: { userId: member.userId, role },
      })}
      busy={busy}
      onRoleChange={onRoleChange}
      onAskRemove={onAskRemove}
      activeCount={dto.party === 'agency' ? (dto.activeCounts?.[member.userId] ?? 0) : 0}
      onAskLeave={mayLeave ? leave.onAsk : undefined}
      focusRoleOnMount={focusRole}
    />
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
  const removal = useMemberRemoval(dto);
  const { confirmingId, ask, keep, remove, isRemoving, removedIds } = removal;
  const leaveAgency = useLeaveAgency(dto);
  const { ask: askLeave, keep: keepLeave } = leaveAgency;
  const [keptId, setKeptId] = useState<string | null>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const removedCount = removedIds.length;
  useEffect(() => {
    // The confirm that held focus unmounts with the row; park focus on the list, not <body>.
    if (removedCount > 0) listRef.current?.focus();
  }, [removedCount]);
  const remaining = sorted.filter((member) => !removedIds.includes(member.userId));
  const { visible, long, searching, noMatch } = pickVisible(remaining, query, showAll);
  const seen = new Set<string>();
  const lines = joinedLines(visible, dto.partyName, seen);
  const showInvites = controls.enabled && !searching;
  const shownInvites = showInvites ? (controls.waiting ?? []) : [];
  const waitingLines = inviteLines(shownInvites, dto.partyName, seen);
  const toggleShowAll = useCallback(() => setShowAll((value) => !value), []);
  const viewerId = dto.viewer.userId;
  const handleAskRemove = useCallback(
    (member: TeamMemberView) => {
      keepLeave();
      ask(member.userId);
    },
    [ask, keepLeave]
  );
  const handleKeep = useCallback(() => {
    setKeptId(confirmingId);
    keep();
  }, [confirmingId, keep]);
  const handleAskLeave = useCallback(() => {
    keep();
    askLeave();
  }, [keep, askLeave]);
  const handleKeepLeave = useCallback(() => {
    setKeptId(viewerId);
    keepLeave();
  }, [viewerId, keepLeave]);
  const leaveControls: LeaveControls = {
    confirming: leaveAgency.confirming,
    leaving: leaveAgency.leaving,
    onAsk: handleAskLeave,
    onKeep: handleKeepLeave,
    onLeave: leaveAgency.leave,
  };

  return (
    <>
      {long && <MemberFilter query={query} onChange={setQuery} />}
      <ul ref={listRef} tabIndex={-1} className="divide-border divide-y outline-none">
        {visible.map((member, index) => (
          <li key={member.userId}>
            <MemberItem
              dto={dto}
              member={member}
              role={roleOf(member)}
              joined={lines[index] ?? { lead: 'Joined', iso: member.origin.at.toISOString() }}
              busy={isBusy(member.userId)}
              confirming={confirmingId === member.userId}
              removing={isRemoving(member.userId)}
              focusRole={
                keptId === member.userId || (leaveAgency.failed && member.userId === viewerId)
              }
              leave={leaveControls}
              onRoleChange={change}
              onAskRemove={handleAskRemove}
              onKeep={handleKeep}
              onRemove={remove}
            />
          </li>
        ))}
        <InviteItems
          party={dto.party}
          invites={shownInvites}
          lines={waitingLines}
          controls={controls}
        />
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
            {showAll ? 'Show fewer' : `Show all ${remaining.length} members`}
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
  const solo = isSoloTeam(dto.party, dto.members, dto.soloAgency);
  const canCompose = invites !== null && !solo;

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
      {composing && invites !== null && !solo && (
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
      {(!solo || waitingCount > 0) && (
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
