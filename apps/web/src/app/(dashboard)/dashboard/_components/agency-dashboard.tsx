import Link from 'next/link';
import { ArrowRight, Briefcase, Check, Clock, CreditCard, Lock, Users } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { BaloCard } from '@/components/balo/card/balo-card';
import { Button } from '@/components/ui/button';
import type { SessionUser } from '@/lib/auth/session';
import { log } from '@/lib/logging';
import { cn } from '@/lib/utils';
import {
  AGENCY_PAYOUTS_HREF,
  AGENCY_TEAM_HREF,
  buildAgencyReadySteps,
  type AgencyReadyStep,
  type AgencyReadyStepState,
} from '../_lib/agency-ready-steps';
import { loadAgencyDashboard, type AgencyDashboardView } from '../_lib/load-agency-dashboard';

/**
 * BAL-699 — the dashboard of an agency member who does not consult. A manager (owner or admin)
 * gets the set-up list until payout details exist, then three stat tiles; a base member gets a
 * pointer to the agency's owners and admins. Both end with a prompt about the viewer's own
 * application: "Start consulting" with none, "Continue your application" for a draft, and nothing
 * once it is in review (counted in the review row) or rejected. No money appears here, and
 * nothing counts down.
 */

const DASHBOARD_HREF = '/dashboard';
const PROJECTS_HREF = '/projects';
const START_CONSULTING_HREF = '/expert/apply';

const TEXT_LINK_CLASSNAME =
  'text-primary focus-visible:ring-ring inline-flex min-h-11 items-center gap-1 self-start rounded-sm text-[13px] font-semibold underline-offset-[3px] transition-colors hover:underline focus-visible:ring-2 focus-visible:outline-none';

function TextLink({
  href,
  children,
}: Readonly<{ href: string; children: React.ReactNode }>): React.JSX.Element {
  return (
    <Link href={href} className={TEXT_LINK_CLASSNAME}>
      {children}
      <ArrowRight className="size-3.5" aria-hidden="true" />
    </Link>
  );
}

const STEP_MARKER: Record<
  AgencyReadyStepState,
  { icon: LucideIcon; className: string; label: string }
> = {
  done: { icon: Check, className: 'bg-success/10 text-success', label: 'Done' },
  todo: { icon: ArrowRight, className: 'bg-primary/10 text-primary', label: 'To do' },
  waiting: { icon: Clock, className: 'bg-muted text-muted-foreground', label: 'Waiting' },
  locked: { icon: Lock, className: 'bg-muted text-muted-foreground', label: 'Not yet' },
};

function StepRow({ step }: Readonly<{ step: AgencyReadyStep }>): React.JSX.Element {
  const marker = STEP_MARKER[step.state];
  const Icon = marker.icon;
  return (
    <li className="border-border flex flex-wrap items-center gap-x-4 gap-y-3 border-b px-5 py-4 last:border-b-0">
      <span
        className={cn(
          'flex size-8 shrink-0 items-center justify-center rounded-full',
          marker.className
        )}
      >
        <Icon className="size-4" aria-hidden="true" />
        <span className="sr-only">{marker.label}</span>
      </span>
      <div className="min-w-0 flex-1 basis-48">
        <p className="text-foreground text-sm font-semibold">{step.title}</p>
        <p className="text-muted-foreground mt-0.5 text-[13.5px] leading-relaxed">{step.body}</p>
      </div>
      {step.action !== null && (
        <Button
          asChild
          size="sm"
          variant={step.state === 'done' ? 'secondary' : 'default'}
          className="min-h-11"
        >
          <Link href={step.action.href}>{step.action.label}</Link>
        </Button>
      )}
    </li>
  );
}

function ReadyChecklist({ view }: Readonly<{ view: AgencyDashboardView }>): React.JSX.Element {
  return (
    <BaloCard as="section" aria-labelledby="agency-ready-heading" className="overflow-hidden">
      <div className="border-border border-b px-5 pt-[18px] pb-3.5">
        <h2 id="agency-ready-heading" className="text-foreground text-base font-semibold">
          Get {view.agencyName} ready
        </h2>
        <p className="text-muted-foreground mt-1 text-[13.5px]">
          Three steps before your consultants can be found and paid.
        </p>
      </div>
      <ol>
        {buildAgencyReadySteps(view).map((step) => (
          <StepRow key={step.key} step={step} />
        ))}
      </ol>
    </BaloCard>
  );
}

function StatTile({
  icon: Icon,
  label,
  value,
  sub,
  action,
}: Readonly<{
  icon: LucideIcon;
  label: string;
  value: string | number;
  sub: string;
  action: React.ReactNode;
}>): React.JSX.Element {
  return (
    <BaloCard as="article" className="flex flex-col gap-2.5 px-[18px] pt-[18px] pb-2">
      <div className="text-muted-foreground flex items-center gap-2">
        <Icon className="size-4" aria-hidden="true" />
        <h3 className="text-[12.5px] font-semibold">{label}</h3>
      </div>
      <p className="text-foreground text-[26px] font-semibold tracking-tight tabular-nums">
        {value}
      </p>
      <p className="text-muted-foreground text-[13px] leading-relaxed">{sub}</p>
      {action}
    </BaloCard>
  );
}

function teamSummary(view: AgencyDashboardView): string {
  if (view.approvedCount > 0) {
    const noun = view.approvedCount === 1 ? 'expert' : 'experts';
    return `${view.approvedCount} approved ${noun}, ${view.inReviewCount} in review`;
  }
  if (view.inReviewCount > 0) return `${view.inReviewCount} in review`;
  return view.memberCount > 1 ? 'None have applied as experts yet' : 'Just you so far';
}

function payoutsSummary(view: AgencyDashboardView): string {
  if (view.hasPayoutDetails) return 'Balo pays earnings here.';
  return view.approvedCount > 0 ? 'Needed now' : 'Opens once an expert is approved';
}

function StatTiles({ view }: Readonly<{ view: AgencyDashboardView }>): React.JSX.Element {
  return (
    <div className="grid grid-cols-1 gap-3.5 md:grid-cols-3">
      <StatTile
        icon={Users}
        label="Team"
        value={view.memberCount}
        sub={teamSummary(view)}
        action={<TextLink href={AGENCY_TEAM_HREF}>Team</TextLink>}
      />
      <StatTile
        icon={Briefcase}
        label="Projects in delivery"
        value={view.liveProjectCount}
        sub={
          view.liveProjectCount > 0
            ? 'Delivered by your experts'
            : 'Projects your experts deliver will show here'
        }
        action={view.canOpenProjects ? <TextLink href={PROJECTS_HREF}>Agency view</TextLink> : null}
      />
      <StatTile
        icon={CreditCard}
        label="Payout details"
        value={view.hasPayoutDetails ? 'Added' : '—'}
        sub={payoutsSummary(view)}
        action={<TextLink href={AGENCY_PAYOUTS_HREF}>Payouts</TextLink>}
      />
    </div>
  );
}

function ContinueApplication({ agencyName }: Readonly<{ agencyName: string }>): React.JSX.Element {
  return (
    <BaloCard
      as="section"
      aria-labelledby="agency-continue-application-heading"
      className="flex flex-col gap-4 px-5 py-4 sm:flex-row sm:items-center"
    >
      <div className="flex-1">
        <h2
          id="agency-continue-application-heading"
          className="text-foreground text-sm font-semibold"
        >
          Your expert application is waiting
        </h2>
        <p className="text-muted-foreground mt-0.5 text-[13.5px]">
          Pick up where you left off. You keep your role at {agencyName}.
        </p>
      </div>
      <Button asChild size="sm" variant="secondary">
        <Link href={START_CONSULTING_HREF}>Continue your application</Link>
      </Button>
    </BaloCard>
  );
}

function OwnApplicationPrompt({
  view,
}: Readonly<{ view: AgencyDashboardView }>): React.JSX.Element | null {
  if (view.ownApplication === 'none') return <StartConsulting agencyName={view.agencyName} />;
  if (view.ownApplication === 'draft') return <ContinueApplication agencyName={view.agencyName} />;
  return null;
}

function StartConsulting({ agencyName }: Readonly<{ agencyName: string }>): React.JSX.Element {
  return (
    <BaloCard
      as="section"
      aria-labelledby="agency-start-consulting-heading"
      className="flex flex-col gap-4 px-5 py-4 sm:flex-row sm:items-center"
    >
      <div className="flex-1">
        <h2 id="agency-start-consulting-heading" className="text-foreground text-sm font-semibold">
          Taking on client work yourself?
        </h2>
        <p className="text-muted-foreground mt-0.5 text-[13.5px]">
          Apply as an expert. You keep your role at {agencyName}.
        </p>
      </div>
      <Button asChild size="sm" variant="secondary">
        <Link href={START_CONSULTING_HREF}>Start consulting</Link>
      </Button>
    </BaloCard>
  );
}

function ManagerDashboard({ view }: Readonly<{ view: AgencyDashboardView }>): React.JSX.Element {
  return (
    <div className="flex max-w-[880px] flex-col gap-5">
      <div>
        <h2 className="text-foreground text-2xl font-semibold">Welcome back, {view.firstName}</h2>
        <p className="text-muted-foreground mt-1.5 text-sm">{view.agencyName} on Balo</p>
      </div>
      {!view.hasPayoutDetails && <ReadyChecklist view={view} />}
      <StatTiles view={view} />
      <OwnApplicationPrompt view={view} />
    </div>
  );
}

function MemberDashboard({ view }: Readonly<{ view: AgencyDashboardView }>): React.JSX.Element {
  return (
    <div className="flex max-w-[720px] flex-col gap-5">
      <div>
        <h2 className="text-foreground text-2xl font-semibold">Welcome, {view.firstName}</h2>
        <p className="text-muted-foreground mt-1.5 text-sm">
          You&apos;re part of {view.agencyName} on Balo.
        </p>
      </div>
      <BaloCard className="px-5 py-[18px]">
        <p className="text-foreground text-[14.5px] leading-relaxed">
          An owner or admin at {view.agencyName} manages the team and payout details, and can make
          you an admin if you need to help run things.
        </p>
        <div className="mt-2">
          <TextLink href={AGENCY_TEAM_HREF}>See the team</TextLink>
        </div>
      </BaloCard>
      <OwnApplicationPrompt view={view} />
    </div>
  );
}

export function AgencyDashboard({
  view,
}: Readonly<{ view: AgencyDashboardView }>): React.JSX.Element {
  return view.manages ? <ManagerDashboard view={view} /> : <MemberDashboard view={view} />;
}

function AgencyDashboardError(): React.JSX.Element {
  return (
    <BaloCard role="alert" className="max-w-[720px] px-6 py-8 text-center">
      <h2 className="text-foreground text-base font-semibold">We couldn’t load your agency</h2>
      <p className="text-muted-foreground mt-1.5 text-sm">
        Something went wrong on our side. Your agency is unchanged.
      </p>
      {/* A real document load, not a client transition: a transition to the page already open
          would not run the failed read again. */}
      <Button asChild size="sm" variant="secondary" className="mt-4">
        <a href={DASHBOARD_HREF}>Try again</a>
      </Button>
    </BaloCard>
  );
}

/**
 * The async server slot: loads the view, and on a failure logs at this boundary and renders an
 * error card with a retry link rather than a route-level error that would take the whole page.
 */
export async function AgencyDashboardSlot({
  user,
  agencyId,
}: Readonly<{ user: SessionUser; agencyId: string }>): Promise<React.JSX.Element> {
  try {
    return <AgencyDashboard view={await loadAgencyDashboard(user, agencyId)} />;
  } catch (error) {
    log.error('Agency dashboard load failed', {
      userId: user.id,
      agencyId,
      error: error instanceof Error ? error.message : String(error),
      stack: error instanceof Error ? error.stack : undefined,
    });
    return <AgencyDashboardError />;
  }
}

export function AgencyDashboardSkeleton(): React.JSX.Element {
  return (
    <div aria-busy="true" className="flex max-w-[880px] flex-col gap-5">
      <div>
        <div className="bg-muted h-7 w-64 animate-pulse rounded" />
        <div className="bg-muted mt-2 h-4 w-40 animate-pulse rounded" />
      </div>
      <BaloCard className="px-5 py-[18px]">
        <div className="bg-muted h-4 w-48 animate-pulse rounded" />
        <div className="space-y-4 pt-4">
          {['a', 'b', 'c'].map((key) => (
            <div key={key} className="flex items-center gap-4">
              <div className="bg-muted size-8 shrink-0 animate-pulse rounded-full" />
              <div className="flex-1 space-y-1.5">
                <div className="bg-muted h-3.5 w-40 animate-pulse rounded" />
                <div className="bg-muted h-3 w-64 animate-pulse rounded" />
              </div>
            </div>
          ))}
        </div>
      </BaloCard>
      <div className="grid grid-cols-1 gap-3.5 md:grid-cols-3">
        {['a', 'b', 'c'].map((key) => (
          <BaloCard key={key} className="space-y-3 px-[18px] py-[18px]">
            <div className="bg-muted h-3.5 w-24 animate-pulse rounded" />
            <div className="bg-muted h-7 w-12 animate-pulse rounded" />
            <div className="bg-muted h-3 w-32 animate-pulse rounded" />
          </BaloCard>
        ))}
      </div>
    </div>
  );
}
