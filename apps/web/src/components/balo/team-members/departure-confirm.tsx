'use client';

import { useCallback, useEffect, useRef } from 'react';
import { Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import type { AgencyWorkItemView, AgencyWorkKind, TeamMemberView } from '@/lib/team-members/types';
import { firstNameOf } from './members-format';

type DepartureKind = 'remove' | 'leave';

interface DepartureConfirmProps {
  kind: DepartureKind;
  partyName: string;
  member: TeamMemberView;
  /**
   * The member's email is on one of the agency's domains, so their login ends with the seat.
   * Null = the domain read failed, so the confirm makes no claim either way.
   */
  retiresLogin: boolean | null;
  /** The live work this member delivers. Null = the read failed. */
  work: readonly AgencyWorkItemView[] | null;
  busy: boolean;
  onKeep: () => void;
  onConfirm: () => void;
}

const KIND_LABEL: Readonly<Record<AgencyWorkKind, string>> = {
  case: 'Case',
  project: 'Project',
  proposal: 'Proposal',
};

function Fate({
  label,
  children,
}: Readonly<{ label: string; children: React.ReactNode }>): React.JSX.Element {
  return (
    <div className="grid gap-x-4 gap-y-1 sm:grid-cols-[120px_1fr]">
      <dt className="text-muted-foreground text-xs font-semibold tracking-wide uppercase">
        {label}
      </dt>
      <dd className="text-foreground m-0 flex flex-col gap-1 text-[13px] leading-relaxed">
        {children}
      </dd>
    </div>
  );
}

function Sub({ children }: Readonly<{ children: React.ReactNode }>): React.JSX.Element {
  return <p className="text-muted-foreground text-[13px] leading-relaxed">{children}</p>;
}

function StopsNow({
  leaving,
  first,
  partyName,
  email,
  retiresLogin,
}: Readonly<{
  leaving: boolean;
  first: string;
  partyName: string;
  email: string;
  retiresLogin: boolean | null;
}>): React.JSX.Element {
  const access = leaving ? 'Your access' : `${first}’s access`;
  return (
    <Fate label="Stops now">
      <p>{`${access} to ${partyName}’s clients, cases and projects`}</p>
      {retiresLogin === true && <p>{`${leaving ? 'This login' : 'The login'}, ${email}`}</p>}
      {retiresLogin === null && (
        <Sub>{`${leaving ? 'Your' : 'Their'} login may stop working if it’s on ${partyName}’s email.`}</Sub>
      )}
    </Fate>
  );
}

function StaysWith({
  leaving,
  first,
  applying,
  retiresLogin,
}: Readonly<{
  leaving: boolean;
  first: string;
  applying: boolean;
  retiresLogin: boolean | null;
}>): React.JSX.Element {
  const it = applying ? 'it' : 'them';
  let sub: string;
  if (retiresLogin === null) {
    sub = leaving
      ? `If your login stops working, create an account with a personal email and Balo support moves ${it} across.`
      : `If their login stops working, ${first} can carry ${it} to an account on a personal email.`;
  } else if (retiresLogin) {
    sub = leaving
      ? `Create an account with a personal email, and Balo support moves ${it} across.`
      : `${first} can carry ${it} to an account on a personal email.`;
  } else {
    sub = leaving
      ? 'You keep signing in and carry on as an independent expert.'
      : `${first} keeps signing in and carries on as an independent expert.`;
  }
  return (
    <Fate label={leaving ? 'Stays with you' : `Stays with ${first}`}>
      <p>
        {applying ? 'The expert application in progress' : 'Balo approval, expertise and ratings'}
      </p>
      <Sub>{sub}</Sub>
    </Fate>
  );
}

function WorkFate({
  leaving,
  first,
  partyName,
  work,
}: Readonly<{
  leaving: boolean;
  first: string;
  partyName: string;
  work: readonly AgencyWorkItemView[];
}>): React.JSX.Element {
  const these = work.length === 1 ? 'this' : 'these';
  return (
    <Fate label={leaving ? `Stays with ${partyName}` : 'Comes to you'}>
      <ul className="m-0 flex list-none flex-col gap-1 p-0">
        {work.map((item) => (
          <li key={item.id}>
            {item.title}{' '}
            <span className="text-muted-foreground">
              {`${KIND_LABEL[item.kind]} for ${item.clientName}`}
            </span>
          </li>
        ))}
      </ul>
      <Sub>
        {leaving
          ? `${partyName} hands ${these} to another expert.`
          : `You and the other admins hand ${these} to another expert once ${first} is removed.`}
      </Sub>
    </Fate>
  );
}

function WorkUnknownFate({
  leaving,
  partyName,
}: Readonly<{ leaving: boolean; partyName: string }>): React.JSX.Element {
  return (
    <Fate label={leaving ? `Stays with ${partyName}` : 'Comes to you'}>
      <Sub>{`We couldn’t load ${leaving ? 'your' : 'their'} current work — it will appear under Needs an expert.`}</Sub>
    </Fate>
  );
}

/**
 * The inline confirm that replaces an agency member's row when an admin removes them or they
 * leave. It spells out what stops, what stays with the person, and which live work comes back to
 * the agency. "Keep" holds the emphasis and the focus (so Enter never departs by accident); the
 * confirm is a ghost with destructive text that goes inert, with a spinner, while the departure is
 * in flight. Escape is Keep. Flat: a border on a tinted fill, no shadow.
 */
export function DepartureConfirm({
  kind,
  partyName,
  member,
  retiresLogin,
  work,
  busy,
  onKeep,
  onConfirm,
}: Readonly<DepartureConfirmProps>): React.JSX.Element {
  const leaving = kind === 'leave';
  const first = firstNameOf(member.name);
  const keepRef = useRef<HTMLButtonElement>(null);
  const standing = member.expert;
  const hasProfile = standing !== null && standing.kind !== 'not_consulting';

  useEffect(() => {
    keepRef.current?.focus();
  }, []);

  const handleKeep = useCallback(() => {
    if (!busy) onKeep();
  }, [busy, onKeep]);

  const handleConfirm = useCallback(() => {
    if (!busy) onConfirm();
  }, [busy, onConfirm]);

  const handleKeyDown = useCallback(
    (event: React.KeyboardEvent<HTMLDivElement>) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        handleKeep();
      }
    },
    [handleKeep]
  );

  return (
    <div
      role="group"
      aria-label={leaving ? `Leave ${partyName}` : `Remove ${member.name}`}
      aria-busy={busy}
      onKeyDown={handleKeyDown}
      className="border-border bg-muted/60 my-2.5 flex flex-col gap-3.5 rounded-2xl border px-4 py-3.5"
    >
      <p className="text-foreground text-sm font-semibold">
        {leaving ? `Leave ${partyName}?` : `Remove ${member.name} from ${partyName}?`}
      </p>
      <dl className="m-0 flex flex-col gap-3">
        <StopsNow
          leaving={leaving}
          first={first}
          partyName={partyName}
          email={member.email}
          retiresLogin={retiresLogin}
        />
        {hasProfile && (
          <StaysWith
            leaving={leaving}
            first={first}
            applying={standing.kind === 'applying'}
            retiresLogin={retiresLogin}
          />
        )}
        {work === null && <WorkUnknownFate leaving={leaving} partyName={partyName} />}
        {work !== null && work.length > 0 && (
          <WorkFate leaving={leaving} first={first} partyName={partyName} work={work} />
        )}
      </dl>
      <div className="flex flex-wrap gap-1.5">
        <Button
          ref={keepRef}
          type="button"
          variant="outline"
          disabled={busy}
          onClick={handleKeep}
          className="min-h-11 sm:min-h-9"
        >
          {leaving ? `Stay at ${partyName}` : `Keep ${first}`}
        </Button>
        <Button
          type="button"
          variant="ghost"
          disabled={busy}
          onClick={handleConfirm}
          className="text-destructive-strong hover:text-destructive-strong min-h-11 sm:min-h-9"
        >
          {busy && <Loader2 className="animate-spin" aria-hidden="true" />}
          {leaving ? `Leave ${partyName}` : `Remove ${first}`}
        </Button>
      </div>
    </div>
  );
}
