'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { AlertCircle, Check, ChevronLeft, Lock, Moon, UserCog } from 'lucide-react';
import * as Sentry from '@sentry/nextjs';
import { toast } from 'sonner';
import { InfoNote, SectionCard } from '@/components/balo/section/section-states';
import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';
import { finishCarryOverAction } from '../_actions/finish-carry-over';
import type { ExpertIdentityPageDto } from '../_lib/expert-identity-types';
import {
  UNEXPECTED_ERROR,
  agencyLabel,
  attentionCopy,
  carriedStatus,
  carriedToast,
  departureLine,
  factRows,
  finishedStatus,
  finishedToast,
  lockNote,
  metaLine,
  NOT_CARRIED_NOTE,
  notApprovedNote,
  nothingMoreNote,
  openProposalNote,
  pageTitle,
  putBackNote,
  resolveEmails,
  restoredStatus,
  restoredToast,
  suspendedOwnerNote,
  todayLabel,
  UNFINISHED_TOAST,
  type ExpertIdentityPhase,
} from '../_lib/expert-identity-view';
import { CarryOverFlow, type CarryDone } from './carry-over-flow';
import { Attention, BusyButton, ChangeRows } from './identity-blocks';
import { PutBackFlow } from './put-back-flow';

interface StaffExpertIdentityWorkspaceProps {
  dto: ExpertIdentityPageDto;
  canAct: boolean;
  /** The label of the permission that gates both writes, for the view-only note. */
  permissionName: string;
}

type OpenCard = 'carry' | 'back' | null;

/** What a write's success leaves on the page until the server's refreshed copy arrives. */
type LocalPhase = Extract<ExpertIdentityPhase, 'unfinished' | 'carried' | 'restored'>;

const OPENER_IDS = {
  carry: 'expert-identity-open-carry',
  back: 'expert-identity-open-back',
} as const;

interface StatusLine {
  kind: 'success' | 'error';
  text: string;
}

/** The two emails a carry-over touched, kept until the server's refreshed copy arrives. */
interface CarriedEmails {
  fromEmail: string;
  toEmail: string;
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

function ProfileHeader({
  phase,
  dto,
  today,
}: Readonly<{
  phase: ExpertIdentityPhase;
  dto: ExpertIdentityPageDto;
  today: string;
}>): React.JSX.Element {
  const dormant = phase === 'dormant';
  const Icon = dormant ? Moon : UserCog;
  return (
    <header className="flex items-center gap-3.5">
      <span
        aria-hidden="true"
        className={cn(
          'flex size-11 flex-none items-center justify-center rounded-xl',
          dormant ? 'bg-muted text-muted-foreground' : 'bg-primary/10 text-primary'
        )}
      >
        <Icon className="size-5" />
      </span>
      <div className="min-w-0">
        <h1 className="text-foreground text-[22px] font-semibold tracking-tight [overflow-wrap:anywhere]">
          {pageTitle(phase, dto.name)}
        </h1>
        <div className="text-muted-foreground mt-1 flex flex-wrap items-center gap-2 text-[13px]">
          <Badge variant="outline">Expert</Badge>
          <span>{metaLine(phase, dto, today)}</span>
        </div>
      </div>
    </header>
  );
}

interface UnfinishedBlockProps {
  dto: ExpertIdentityPageDto;
  accountEmail: string;
  canAct: boolean;
  /** This tool carried the profile to its current owner, so the last step can be finished here. */
  finishable: boolean;
  finishing: boolean;
  disabled: boolean;
  error: string | null;
  headingRef: React.RefObject<HTMLHeadingElement | null>;
  onFinish: () => void;
}

function UnfinishedBlock({
  dto,
  accountEmail,
  canAct,
  finishable,
  finishing,
  disabled,
  error,
  headingRef,
  onFinish,
}: Readonly<UnfinishedBlockProps>): React.JSX.Element {
  if (!finishable) return <InfoNote>{NOT_CARRIED_NOTE}</InfoNote>;
  const { title, body } = attentionCopy(dto.firstName, accountEmail);
  return (
    <Attention title={title} headingRef={headingRef}>
      <p>{body}</p>
      {error !== null && (
        <p role="alert" className="text-destructive text-xs font-medium">
          {error}
        </p>
      )}
      {canAct && (
        <BusyButton busy={finishing} disabled={disabled} onClick={onFinish}>
          Finish setting up
        </BusyButton>
      )}
    </Attention>
  );
}

interface CardProps {
  dto: ExpertIdentityPageDto;
  canAct: boolean;
  open: OpenCard;
  /** A request is running somewhere on the page: every opener is inert. */
  locked: boolean;
  onOpen: (card: Exclude<OpenCard, null>) => void;
  onClose: () => void;
  onStale: (error: string) => void;
  onBusyChange: (busy: boolean) => void;
}

function CarryCard({
  dto,
  canAct,
  open,
  locked,
  onOpen,
  onClose,
  onStale,
  onBusyChange,
  onCarried,
}: Readonly<CardProps & { onCarried: (done: CarryDone) => void }>): React.JSX.Element {
  const { firstName } = dto;
  const agency = agencyLabel(dto);
  const handleOpen = useCallback((): void => onOpen('carry'), [onOpen]);
  const canCarry =
    canAct && dto.approved && !dto.openProposal && !dto.ownerSuspended && open !== 'carry';
  return (
    <SectionCard
      title={`Carry over to ${firstName}’s own account`}
      description={`For someone who has left ${agency} for good. The profile moves to a Balo account ${firstName} created with a different email.`}
      headerRight={
        canCarry && (
          <BusyButton
            id={OPENER_IDS.carry}
            variant="outline"
            disabled={locked}
            onClick={handleOpen}
          >
            Carry over
          </BusyButton>
        )
      }
    >
      {!dto.approved && <InfoNote>{notApprovedNote(firstName)}</InfoNote>}
      {dto.approved && dto.ownerSuspended && <InfoNote>{suspendedOwnerNote(firstName)}</InfoNote>}
      {dto.approved && dto.openProposal && (
        <InfoNote>{openProposalNote(firstName, agency)}</InfoNote>
      )}
      {open === 'carry' && (
        <CarryOverFlow
          dto={dto}
          onClose={onClose}
          onDone={onCarried}
          onStale={onStale}
          onBusyChange={onBusyChange}
        />
      )}
    </SectionCard>
  );
}

function PutBackCard({
  dto,
  canAct,
  open,
  locked,
  onOpen,
  onClose,
  onStale,
  onBusyChange,
  onRestored,
}: Readonly<CardProps & { onRestored: () => void }>): React.JSX.Element | null {
  const { firstName } = dto;
  const handleOpen = useCallback((): void => onOpen('back'), [onOpen]);
  if (dto.departure === null) return null;
  const agency = dto.departure.agencyName;
  const note = putBackNote(dto.putBack, firstName, true);
  return (
    <SectionCard
      title={`Put ${firstName} back at ${agency}`}
      description={`For a removal made by mistake, or someone who is returning. ${firstName} comes back on the same login, as an expert.`}
      headerRight={
        canAct &&
        dto.putBack === 'available' &&
        open !== 'back' && (
          <BusyButton id={OPENER_IDS.back} variant="outline" disabled={locked} onClick={handleOpen}>
            Put back
          </BusyButton>
        )
      }
    >
      {note !== null && <InfoNote>{note}</InfoNote>}
      {open === 'back' && (
        <PutBackFlow
          dto={dto}
          onClose={onClose}
          onDone={onRestored}
          onStale={onStale}
          onBusyChange={onBusyChange}
        />
      )}
    </SectionCard>
  );
}

/**
 * The staff expert-identity page body. One component owns the page's state machine: `phase`
 * starts as the server's state and moves only on a write's success (the server re-renders
 * through `revalidatePath`, but `useState` does not re-initialise, so the client keeps its own
 * phase). One card is open at a time. The writes live in the Server Actions; this component
 * renders their results, toasts, and moves focus to whatever now explains the page.
 */
export function StaffExpertIdentityWorkspace({
  dto,
  canAct,
  permissionName,
}: Readonly<StaffExpertIdentityWorkspaceProps>): React.JSX.Element {
  const router = useRouter();
  const [localPhase, setLocalPhase] = useState<LocalPhase | null>(null);
  const [open, setOpen] = useState<OpenCard>(null);
  const [status, setStatus] = useState<StatusLine | null>(null);
  const [announcements, setAnnouncements] = useState(0);
  const [carried, setCarried] = useState<CarriedEmails | null>(null);
  const [finishing, setFinishing] = useState(false);
  const [finishError, setFinishError] = useState<string | null>(null);
  const [flowBusy, setFlowBusy] = useState(false);
  const [closedCards, setClosedCards] = useState(0);
  const returnFocusTo = useRef<Exclude<OpenCard, null> | null>(null);
  const statusRef = useRef<HTMLParagraphElement>(null);
  const attentionRef = useRef<HTMLHeadingElement>(null);

  // The page follows the server's state; a local phase holds only what this page's own write left.
  const phase: ExpertIdentityPhase = localPhase ?? dto.state;

  // Cancel closes the card; its opener button is back, so focus returns there.
  useEffect(() => {
    const card = returnFocusTo.current;
    if (closedCards === 0 || card === null) return;
    returnFocusTo.current = null;
    document.getElementById(OPENER_IDS[card])?.focus();
  }, [closedCards]);

  // The pressed button unmounts; land on whatever now explains the page.
  useEffect(() => {
    if (announcements === 0) return;
    if (phase === 'unfinished') attentionRef.current?.focus();
    else statusRef.current?.focus();
  }, [announcements, phase]);

  const announce = useCallback((next: StatusLine | null): void => {
    setOpen(null);
    setStatus(next);
    setAnnouncements((count) => count + 1);
  }, []);

  const handleOpen = useCallback((card: Exclude<OpenCard, null>): void => {
    setStatus(null);
    setOpen(card);
  }, []);
  const handleClose = useCallback((): void => {
    returnFocusTo.current = open;
    setOpen(null);
    setClosedCards((count) => count + 1);
  }, [open]);
  const handleStale = useCallback(
    (error: string): void => {
      setLocalPhase(null);
      setCarried(null);
      announce({ kind: 'error', text: error });
    },
    [announce]
  );

  const first = dto.firstName;
  const agency = agencyLabel(dto);

  const handleCarried = useCallback(
    (done: CarryDone): void => {
      setCarried({ fromEmail: dto.ownerEmail, toEmail: done.email });
      if (done.phase === 'carried') {
        setLocalPhase('carried');
        announce({ kind: 'success', text: carriedStatus(done.email, done.landing, first) });
        toast.success(carriedToast(done.email));
        return;
      }
      setLocalPhase('unfinished');
      announce(null);
      toast.error(UNFINISHED_TOAST);
    },
    [announce, dto.ownerEmail, first]
  );

  const handleRestored = useCallback((): void => {
    setLocalPhase('restored');
    announce({ kind: 'success', text: restoredStatus(dto.name, agency, dto.ownerEmail) });
    toast.success(restoredToast(dto.name, agency));
  }, [agency, announce, dto.name, dto.ownerEmail]);

  const finish = useCallback(async (): Promise<void> => {
    setFinishing(true);
    setFinishError(null);
    try {
      const result = await finishCarryOverAction({ expertProfileId: dto.expertProfileId });
      if (result.success) {
        setLocalPhase('carried');
        announce({ kind: 'success', text: finishedStatus(result.landing, first) });
        toast.success(finishedToast(dto.name));
      } else if (result.code === 'stale') {
        toast.error(result.error);
        handleStale(result.error);
      } else {
        setFinishError(result.error);
        toast.error(result.error);
      }
      router.refresh();
    } finally {
      setFinishing(false);
    }
  }, [announce, dto.expertProfileId, dto.name, first, handleStale, router]);

  const handleFinish = useCallback((): void => {
    if (finishing) return;
    finish().catch((error: unknown) => {
      Sentry.captureException(error);
      setFinishError(UNEXPECTED_ERROR);
      toast.error(UNEXPECTED_ERROR);
    });
  }, [finish, finishing]);

  const today = phase === 'carried' || phase === 'restored' ? todayLabel() : '';
  const emails = resolveEmails(phase, dto, carried);
  const description = departureLine(dto);
  const dormant = phase === 'dormant';
  const locked = finishing || flowBusy;
  const cardProps = {
    dto,
    canAct,
    open,
    locked,
    onOpen: handleOpen,
    onClose: handleClose,
    onStale: handleStale,
    onBusyChange: setFlowBusy,
  };

  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-4">
      <Link
        href="/admin/lookup"
        className="text-muted-foreground hover:text-foreground focus-visible:ring-ring -ml-1 inline-flex min-h-[44px] w-fit items-center gap-1 rounded-lg text-sm transition-colors focus-visible:ring-2 focus-visible:outline-none"
      >
        <ChevronLeft className="size-4" aria-hidden="true" />
        Back to Lookup
      </Link>

      <ProfileHeader phase={phase} dto={dto} today={today} />

      <SectionCard title="Profile" description={description ?? undefined}>
        <ChangeRows rows={factRows(phase, dto, emails)} />
      </SectionCard>

      <div aria-live="polite">
        {status !== null && <StatusMessage status={status} innerRef={statusRef} />}
      </div>

      {phase === 'unfinished' && (
        <UnfinishedBlock
          dto={dto}
          accountEmail={emails.accountEmail}
          canAct={canAct}
          finishable={dto.finishable || carried !== null}
          finishing={finishing}
          disabled={flowBusy}
          error={finishError}
          headingRef={attentionRef}
          onFinish={handleFinish}
        />
      )}

      {phase !== 'dormant' && phase !== 'unfinished' && (
        <InfoNote>{nothingMoreNote(phase, dto)}</InfoNote>
      )}

      {dormant && <CarryCard {...cardProps} onCarried={handleCarried} />}
      {dormant && <PutBackCard {...cardProps} onRestored={handleRestored} />}

      {!canAct && (dormant || phase === 'unfinished') && (
        <InfoNote icon={Lock}>{lockNote(permissionName)}</InfoNote>
      )}
    </div>
  );
}
