import Link from 'next/link';
import { CircleCheck, Info, TriangleAlert, type LucideIcon } from 'lucide-react';
import { cn } from '@/lib/utils';
import type { ClientSetupDomainCheck } from '@/lib/client-setup/classify-domain';

type Tone = 'success' | 'info' | 'warning';

const TONE_CLASSES: Record<Tone, { box: string; icon: string }> = {
  success: { box: 'border-success/30 bg-success/10', icon: 'text-success' },
  info: { box: 'border-info/30 bg-info/10', icon: 'text-info' },
  warning: { box: 'border-warning/40 bg-warning/10', icon: 'text-warning' },
};

const TONE_ICONS: Record<Tone, LucideIcon> = {
  success: CircleCheck,
  info: Info,
  warning: TriangleAlert,
};

const ACTION_CLASS =
  'text-primary focus-visible:ring-ring inline-flex min-h-11 items-center rounded-md text-sm font-medium underline-offset-4 hover:underline focus-visible:ring-2 focus-visible:outline-none';

interface Callout {
  tone: Tone;
  title: string;
  body: string;
  /** Present only when the form stops: the way into the existing company in Lookup. */
  lookup?: { href: string; label: string };
  alert?: boolean;
}

interface DomainCheckCalloutProps {
  check: ClientSetupDomainCheck;
  /** When given, the callout offers a "Check again" control that re-runs the domain check. */
  onCheckAgain?: () => void;
  /** What staff have typed so far: names the company in the copy; may be empty. */
  companyName: string;
  contactFirstName: string;
}

const setUpOnFormatter = new Intl.DateTimeFormat('en-AU', { day: 'numeric', month: 'long' });

function formatSetUpOn(iso: string): string {
  return setUpOnFormatter.format(new Date(iso));
}

/** Sentence-start casing for copy built from a name that may fall back to "the contact". */
function capitalise(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** "{n} people with {domain} addresses use it. " — empty when nobody does (a check-to-submit race). */
function memberCountSentence(count: number, domain: string): string {
  if (count <= 0) return '';
  if (count === 1) return `1 person with ${domain} addresses uses it. `;
  return `${count} people with ${domain} addresses use it. `;
}

function onBaloCallout(check: Extract<ClientSetupDomainCheck, { state: 'on_balo' }>): Callout {
  const lookup = { href: check.lookupHref, label: `Open ${check.partyName} in Lookup` };
  const title = `${check.partyName} is already on Balo`;
  if (check.partyType === 'agency') {
    return {
      tone: 'info',
      alert: true,
      title,
      body: `${check.partyName} is an agency on Balo — this domain can't be used for a client company. Use the contact's company address.`,
      lookup,
    };
  }
  const people = memberCountSentence(check.memberCount, check.domain);
  return {
    tone: 'info',
    alert: true,
    title,
    body: `${people}A company that's on Balo raises its own requests, so this form stops here. Ask someone on their team to raise it, and you can take it from there on the request page.`,
    lookup,
  };
}

function unclaimedCallout(
  check: Extract<ClientSetupDomainCheck, { state: 'unclaimed' }>,
  first: string
): Callout {
  const joins = `${first} can act on this proposal once they sign in.`;
  const body =
    check.contact === null
      ? `Balo set it up earlier. This request joins it. ${capitalise(joins)}`
      : `Balo set it up on ${formatSetUpOn(check.contact.setUpOnIso)} for a proposal to ${check.contact.name}. This request joins it. ${check.contact.name} stays the contact who becomes its owner, and ${joins}`;
  return {
    tone: 'info',
    title: `${check.companyName} is set up, but nobody has signed in yet`,
    body,
  };
}

function calloutFor(check: ClientSetupDomainCheck, company: string, first: string): Callout {
  switch (check.state) {
    case 'new':
      return {
        tone: 'success',
        title: `No company on Balo uses ${check.domain}`,
        body: `We'll set up ${company} with ${first} as its contact. It stays unclaimed until ${first} signs in, and ${first} becomes its owner then.`,
      };
    case 'unclaimed':
      return unclaimedCallout(check, first);
    case 'on_balo':
      return onBaloCallout(check);
    case 'personal':
      return {
        tone: 'warning',
        title: "That's a personal address",
        body: `Colleagues can't join ${company} by domain if the contact signs in with ${check.domain}. Use their work address if they have one.`,
      };
  }
}

/**
 * BAL-693 — the domain-check result on the staff setup screen: one tone and one block of copy per
 * state, taken from screen 1 of `proposal-before-signup.jsx`. `on_balo` carries `role="alert"`
 * because it stops the form.
 */
export function DomainCheckCallout({
  check,
  onCheckAgain,
  companyName,
  contactFirstName,
}: Readonly<DomainCheckCalloutProps>): React.JSX.Element {
  const company = companyName.trim() === '' ? 'their company' : companyName.trim();
  const first = contactFirstName.trim() === '' ? 'the contact' : contactFirstName.trim();
  const callout = calloutFor(check, company, first);
  const Icon = TONE_ICONS[callout.tone];
  const tone = TONE_CLASSES[callout.tone];

  return (
    <div
      role={callout.alert === true ? 'alert' : 'status'}
      data-tone={callout.tone}
      className={cn('flex gap-3 rounded-xl border p-4', tone.box)}
    >
      <Icon className={cn('mt-0.5 size-[18px] shrink-0', tone.icon)} aria-hidden="true" />
      <div className="flex flex-col gap-2">
        <p className="text-foreground text-sm font-semibold">{callout.title}</p>
        <p className="text-muted-foreground text-sm leading-relaxed">{callout.body}</p>
        {callout.lookup || onCheckAgain ? (
          <div className="flex flex-wrap items-center gap-x-4">
            {callout.lookup ? (
              <Link href={callout.lookup.href} className={ACTION_CLASS}>
                {callout.lookup.label}
              </Link>
            ) : null}
            {onCheckAgain ? (
              <button type="button" onClick={onCheckAgain} className={ACTION_CLASS}>
                Check again
              </button>
            ) : null}
          </div>
        ) : null}
      </div>
    </div>
  );
}
