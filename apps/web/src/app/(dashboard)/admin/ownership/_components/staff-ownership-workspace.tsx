'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { AlertCircle, Building2, Check, ChevronLeft, Lock, Users } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { InfoNote, SectionCard, SectionError } from '@/components/balo/section/section-states';
import { cn } from '@/lib/utils';
import { memberCountLabel } from '../../domains/_lib/staff-domain-view';
import type { OwnershipMemberDto, OwnershipPartyDto } from '../_lib/ownership-types';
import {
  FOOTER_COPY,
  firstName,
  ownershipFooterKind,
  splitOwnership,
  teammatesCardCopy,
} from '../_lib/ownership-view';
import { OwnershipMemberRow, makeOwnerButtonId } from './ownership-member-row';
import { TransferConfirm } from './transfer-confirm';

interface StaffOwnershipWorkspaceProps {
  party: OwnershipPartyDto;
  /** `null` means the read failed; the page shows its error state instead. */
  members: readonly OwnershipMemberDto[] | null;
  canTransfer: boolean;
  /** The label of the permission that gates the transfer, for the view-only note. */
  permissionName: string;
}

interface StatusLine {
  kind: 'success' | 'error';
  text: string;
}

function StatusMessage({
  status,
  innerRef,
}: Readonly<{
  status: StatusLine;
  innerRef: React.RefObject<HTMLParagraphElement | null>;
}>): React.JSX.Element {
  const Icon = status.kind === 'error' ? AlertCircle : Check;
  return (
    <p
      ref={innerRef}
      tabIndex={-1}
      className={cn(
        'flex items-start gap-1.5 text-sm font-medium outline-none',
        status.kind === 'success' ? 'text-success-strong' : 'text-destructive'
      )}
    >
      <Icon className="mt-0.5 size-4 flex-none" aria-hidden="true" />
      {status.text}
    </p>
  );
}

function OwnerCardBody({
  partyName,
  members,
  owner,
  canAct,
  onRetry,
}: Readonly<{
  partyName: string;
  members: readonly OwnershipMemberDto[] | null;
  owner: OwnershipMemberDto | null;
  canAct: boolean;
  onRetry: () => void;
}>): React.JSX.Element {
  if (members === null) return <SectionError label={`${partyName}’s team`} onRetry={onRetry} />;
  if (owner === null) {
    return (
      <p className="text-muted-foreground text-[13.5px] leading-relaxed">
        {canAct
          ? 'No owner on record. Choose a teammate below to make owner.'
          : 'No owner on record.'}
      </p>
    );
  }
  return <OwnershipMemberRow member={owner} isOwner />;
}

function typeLabel(party: OwnershipPartyDto): string {
  if (party.isPersonal) return 'Personal workspace';
  return party.partyType === 'company' ? 'Company' : 'Agency';
}

/**
 * The staff ownership page body: the owner, the teammates ownership could move to, and the
 * inline confirmation for the write. The writes live in `transferPartyOwnershipAction` (when an
 * owner exists) and `assignPartyOwnerAction` (when none is on record); this component renders
 * the result and refreshes the page data.
 */
export function StaffOwnershipWorkspace({
  party,
  members,
  canTransfer,
  permissionName,
}: Readonly<StaffOwnershipWorkspaceProps>): React.JSX.Element {
  const router = useRouter();
  const [openId, setOpenId] = useState<string | null>(null);
  const [status, setStatus] = useState<StatusLine | null>(null);
  const [announcements, setAnnouncements] = useState(0);
  const [restoreFocusId, setRestoreFocusId] = useState<string | null>(null);
  // The owner id (null for an ownerless party) the last write was made against; undefined before any write.
  const [doneForOwnerId, setDoneForOwnerId] = useState<string | null | undefined>(undefined);
  const statusRef = useRef<HTMLParagraphElement>(null);

  // The chosen row's button unmounts with focus on it; land on the status line instead of <body>.
  useEffect(() => {
    if (announcements > 0) statusRef.current?.focus();
  }, [announcements]);

  // "Keep as owner" closes the panel that held focus; return to the row's "Make owner" button.
  useEffect(() => {
    if (restoreFocusId === null) return;
    document.getElementById(makeOwnerButtonId(restoreFocusId))?.focus();
    setRestoreFocusId(null);
  }, [restoreFocusId]);

  const retry = useCallback((): void => router.refresh(), [router]);
  const handleMakeOwner = useCallback((member: OwnershipMemberDto): void => {
    setStatus(null);
    setOpenId(member.userId);
  }, []);

  const memberList = useMemo(() => members ?? [], [members]);
  const { owner, teammates } = useMemo(() => splitOwnership(memberList), [memberList]);
  const ownerId = owner?.userId ?? null;

  const handleKeep = useCallback((): void => {
    setRestoreFocusId(openId);
    setOpenId(null);
  }, [openId]);
  const handleStale = useCallback((errorMessage: string): void => {
    setOpenId(null);
    setStatus({ kind: 'error', text: errorMessage });
    setAnnouncements((count) => count + 1);
  }, []);
  const handleDone = useCallback(
    (statusMessage: string): void => {
      setOpenId(null);
      setStatus({ kind: 'success', text: statusMessage });
      setDoneForOwnerId(ownerId);
      setAnnouncements((count) => count + 1);
    },
    [ownerId]
  );

  const footerKind = ownershipFooterKind({ party, owner, teammates, canTransfer });
  const canAct = canTransfer && footerKind === null;
  const awaitingRefresh = doneForOwnerId !== undefined && doneForOwnerId === ownerId;
  const PartyIcon = party.partyType === 'company' ? Building2 : Users;

  let footer: React.ReactNode = null;
  if (members !== null && footerKind !== null) {
    footer = (
      <InfoNote icon={footerKind === 'view_only' ? Lock : undefined}>
        {FOOTER_COPY[footerKind]({
          partyName: party.name,
          ownerFirstName: owner === null ? '' : firstName(owner.name),
          permissionName,
        })}
      </InfoNote>
    );
  }

  const showTeammates = members !== null && teammates.length > 0;
  const cardCopy = teammatesCardCopy({ canAct, owner, partyName: party.name });

  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-4">
      <Link
        href="/admin/lookup"
        className="text-muted-foreground hover:text-foreground focus-visible:ring-ring -ml-1 inline-flex min-h-[44px] w-fit items-center gap-1 rounded-lg text-sm transition-colors focus-visible:ring-2 focus-visible:outline-none"
      >
        <ChevronLeft className="size-4" aria-hidden="true" />
        Back to Lookup
      </Link>

      <header className="flex items-center gap-3.5">
        <span
          aria-hidden="true"
          className="bg-primary/10 text-primary flex size-11 flex-none items-center justify-center rounded-xl"
        >
          <PartyIcon className="size-5" />
        </span>
        <div className="min-w-0">
          <h1 className="text-foreground text-[22px] font-semibold tracking-tight [overflow-wrap:anywhere]">
            {`${party.name} ownership`}
          </h1>
          <div className="text-muted-foreground mt-1 flex flex-wrap items-center gap-2 text-[13px]">
            <Badge variant="outline">{typeLabel(party)}</Badge>
            <span>{memberCountLabel(party.memberCount)}</span>
          </div>
        </div>
      </header>

      <SectionCard
        title="Owner"
        description={
          owner === null && members !== null
            ? 'This team has no owner on record.'
            : 'Every team keeps one owner. Only the owner can change or remove an admin.'
        }
      >
        <OwnerCardBody
          partyName={party.name}
          members={members}
          owner={owner}
          canAct={canAct}
          onRetry={retry}
        />
      </SectionCard>

      <div aria-live="polite">
        {status !== null && <StatusMessage status={status} innerRef={statusRef} />}
      </div>

      {showTeammates && (
        <SectionCard title={cardCopy.title} description={cardCopy.description}>
          <ul className="divide-border divide-y">
            {teammates.map((member) => (
              <li key={member.userId} className="py-3 first:pt-0 last:pb-0">
                <OwnershipMemberRow
                  member={member}
                  canMakeOwner={canAct && openId !== member.userId}
                  makeOwnerDisabled={awaitingRefresh}
                  onMakeOwner={handleMakeOwner}
                />
                {canAct && openId === member.userId && (
                  <TransferConfirm
                    party={party}
                    owner={owner}
                    target={member}
                    members={memberList}
                    onKeep={handleKeep}
                    onStale={handleStale}
                    onDone={handleDone}
                  />
                )}
              </li>
            ))}
          </ul>
        </SectionCard>
      )}

      {footer}
    </div>
  );
}
