import Link from 'next/link';
import { AlertTriangle, Lock, ReceiptText } from 'lucide-react';
import { formatRatePercent } from '@balo/shared/tax';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { formatZonedLongDate } from '@/lib/format/local-date';
import type { AdminKickoffTaxView } from '@/lib/project-request/admin-kickoff-billing-view';
import type { CompanyTaxBasis } from '@/lib/tax/proposal-tax-preview';
import { formatWholeCurrency } from '@/lib/utils/currency';
import { RetryTaxLockButton } from './retry-tax-lock-button';
import { TeamInAustraliaFlag } from './team-in-australia-flag';

interface AdminKickoffTaxSectionProps {
  tax: AdminKickoffTaxView;
  requestId: string;
}

type LockedTax = Extract<AdminKickoffTaxView, { state: 'locked' }>;
type PreviewTax = Extract<AdminKickoffTaxView, { state: 'preview' }>;
type HeldTax = Extract<AdminKickoffTaxView, { state: 'held' }>;

const TAX_RULES_HREF = '/admin/config/tax';
/** Balo staff work in Melbourne, so a lock date reads as the day it landed there. */
const STAFF_ZONE = 'Australia/Melbourne';

const PREVIEW_UNKNOWN = 'Works out when the client confirms billing details';
const PREVIEW_NO_RULE = 'No tax rule matches this client yet';
const TEAM_IN_AU_SUFFIX = ' (team in Australia)';

/**
 * The headline for a live preview. A basis that applies reads "GST 10%", a zero-rated one reads
 * its invoice note, and the two unresolved states say what would settle them.
 */
function previewHeadline(basis: CompanyTaxBasis, deliveredToAustralia: boolean): string {
  switch (basis.state) {
    case 'applies': {
      const base = `${basis.label} ${formatRatePercent(basis.rateBps)}`;
      // The flag changes nothing for an Australian client, so only an overseas one is marked.
      return deliveredToAustralia && basis.countryCode !== 'AU'
        ? `${base}${TEAM_IN_AU_SUFFIX}`
        : base;
    }
    case 'none':
      return basis.note ?? basis.label;
    case 'unknown':
      return PREVIEW_UNKNOWN;
    case 'no_rule':
      return PREVIEW_NO_RULE;
  }
}

/** "A$23,400 + A$2,340 GST = A$25,740" for a positive rate; the bare amount otherwise. */
function upfrontLine(upfront: NonNullable<LockedTax['upfront']>, label: string): string {
  const money = (cents: number): string => formatWholeCurrency(cents, upfront.currency);
  if (upfront.taxCents === 0) {
    return money(upfront.amountCents);
  }
  return `${money(upfront.amountCents)} + ${money(upfront.taxCents)} ${label} = ${money(upfront.totalCents)}`;
}

/** The "country said X; billing says Y" opener, only when the two countries differ. */
function countrySentence(differed: NonNullable<LockedTax['differed']>): string | null {
  const { companyCountryCode, billingCountryCode } = differed;
  if (companyCountryCode === null || companyCountryCode === billingCountryCode) {
    return null;
  }
  return `The company's country said ${companyCountryCode}; the billing details say ${billingCountryCode}.`;
}

/** The rate comparison used when neither the country nor the totals changed the story. */
function rateSentence(tax: LockedTax, differed: NonNullable<LockedTax['differed']>): string {
  const lockedRate = formatRatePercent(tax.rateBps);
  if (differed.previewRateBps === null) {
    return `The preview found no matching tax rule. The locked rate is ${lockedRate}.`;
  }
  return `The preview rate was ${formatRatePercent(differed.previewRateBps)}. The locked rate is ${lockedRate}.`;
}

/** The "invoice is X, not Y" sentence, dropped when nothing is due upfront. */
function totalsSentence(tax: LockedTax): string | null {
  const { upfront, differed } = tax;
  if (upfront === null || differed?.previewTotalCents == null) {
    return null;
  }
  const money = (cents: number): string => formatWholeCurrency(cents, upfront.currency);
  return `The upfront invoice is ${money(upfront.totalCents)}, not ${money(differed.previewTotalCents)}. The client sees the new total on the invoice.`;
}

/**
 * BAL-713 — the staff "Tax" section of the kickoff billing panel. Server-rendered, semantic
 * tokens only, amounts in `font-mono tabular-nums`. Four states (see {@link AdminKickoffTaxView}):
 * the lock the client's billing confirmation wrote (with an amber note when the tax changed from
 * the preview), a live preview with the "team in Australia" flag, a held lock that needs a rule
 * fixed, and a project approved without any tax on file.
 */
export function AdminKickoffTaxSection({
  tax,
  requestId,
}: Readonly<AdminKickoffTaxSectionProps>): React.JSX.Element {
  return (
    <section aria-labelledby="admin-tax-heading">
      <div className="mb-3 flex items-center gap-1.5">
        <ReceiptText className="text-muted-foreground h-3.5 w-3.5" aria-hidden="true" />
        <h4
          id="admin-tax-heading"
          className="text-muted-foreground text-[11px] font-semibold tracking-wide uppercase"
        >
          Tax
        </h4>
      </div>
      <TaxBody tax={tax} requestId={requestId} />
    </section>
  );
}

function TaxBody({ tax, requestId }: Readonly<AdminKickoffTaxSectionProps>): React.JSX.Element {
  switch (tax.state) {
    case 'locked':
      return <LockedTaxBody tax={tax} />;
    case 'preview':
      return <PreviewTaxBody tax={tax} requestId={requestId} />;
    case 'held':
      return <HeldTaxBody tax={tax} requestId={requestId} />;
    case 'not_locked_approved':
      return (
        <p className="text-muted-foreground text-[12.5px] leading-relaxed">
          No tax was locked for this project.
        </p>
      );
  }
}

function LockedTaxBody({ tax }: Readonly<{ tax: LockedTax }>): React.JSX.Element {
  const countryLine = tax.differed === null ? null : countrySentence(tax.differed);
  const totalsLine = totalsSentence(tax);
  const fallbackLine =
    tax.differed !== null && countryLine === null && totalsLine === null
      ? rateSentence(tax, tax.differed)
      : null;

  return (
    <div className="flex flex-col gap-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-foreground text-[15px] font-semibold">{tax.headline}</p>
        <Badge variant="outline" className="border-primary/30 bg-primary/10 text-primary gap-1">
          <Lock aria-hidden="true" />
          Locked {formatZonedLongDate(tax.lockedAtIso, STAFF_ZONE)}
        </Badge>
      </div>

      {tax.differed !== null && (
        <Callout tone="warning" title="Tax changed when billing details were confirmed">
          {countryLine !== null && <p>{countryLine}</p>}
          {totalsLine !== null && <p>{totalsLine}</p>}
          {fallbackLine !== null && <p>{fallbackLine}</p>}
        </Callout>
      )}

      <div className="flex flex-col gap-2.5">
        <TaxRow label="Billed by" value={tax.billedBy} />
        <TaxRow label="Rule" value={tax.ruleAudience} />
        {tax.upfront !== null && (
          <TaxRow label="Upfront invoice" value={upfrontLine(tax.upfront, tax.label)} mono />
        )}
      </div>

      {tax.differed === null && (
        <p className="text-muted-foreground text-[11.5px] leading-relaxed">
          Locked when the client confirmed billing details. Later rule changes don&apos;t touch this
          project.
        </p>
      )}
    </div>
  );
}

function PreviewTaxBody({
  tax,
  requestId,
}: Readonly<{ tax: PreviewTax; requestId: string }>): React.JSX.Element {
  return (
    <div className="flex flex-col gap-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-foreground text-[15px] font-semibold">
          {previewHeadline(tax.basis, tax.deliveredToAustralia)}
        </p>
        <Badge variant="secondary">Preview · locks at billing</Badge>
      </div>
      {tax.basis.state === 'no_rule' && (
        <div className="flex flex-wrap items-center gap-2">
          <p className="text-muted-foreground text-[12.5px] leading-relaxed">
            If this isn&apos;t fixed, the invoice will be held at billing.
          </p>
          <Button asChild variant="outline" size="sm">
            <Link href={TAX_RULES_HREF}>Open tax rules</Link>
          </Button>
        </div>
      )}
      {tax.canFlag && (
        <TeamInAustraliaFlag
          requestId={requestId}
          companyId={tax.companyId}
          deliveredToAustralia={tax.requestDeliveredToAustralia}
          companyFlagCompanyId={tax.companyFlagCompanyId}
        />
      )}
    </div>
  );
}

interface HeldCopy {
  title: string;
  tone: CalloutTone;
  body: string;
}

const HELD_TAIL = "so the tax can't lock and the invoice isn't created.";
const HELD_CLEARS = 'This is in the admin queue and clears itself once the tax locks.';

function heldCopy(tax: HeldTax): HeldCopy {
  if (tax.ruleAppliesNow) {
    return {
      title: 'A tax rule applies now',
      tone: 'warning',
      body: 'Try again to lock the tax so the upfront invoice can go ahead.',
    };
  }
  if (tax.ruleGap) {
    return {
      title: 'Upfront invoice held: no tax rule applies',
      tone: 'destructive',
      body: `${tax.reasonSentence}, ${HELD_TAIL} Fix the rule, then try again. ${HELD_CLEARS}`,
    };
  }
  return {
    title: 'Upfront invoice held: billing details need attention',
    tone: 'destructive',
    body: `${tax.reasonSentence}, ${HELD_TAIL} The client needs to add or correct their billing details. Once they have, use Try again to lock the tax. ${HELD_CLEARS}`,
  };
}

function HeldTaxBody({
  tax,
  requestId,
}: Readonly<{ tax: HeldTax; requestId: string }>): React.JSX.Element {
  const { title, tone, body } = heldCopy(tax);

  return (
    <div className="flex flex-col gap-2.5">
      <Callout tone={tone} title={title}>
        <p>{body}</p>
        {(tax.ruleGap || tax.canRetry) && (
          <div className="mt-1 flex flex-wrap items-center gap-2">
            {tax.ruleGap && (
              <Button asChild variant="outline" size="sm">
                <Link href={TAX_RULES_HREF}>Open tax rules</Link>
              </Button>
            )}
            {tax.canRetry && <RetryTaxLockButton requestId={requestId} />}
          </div>
        )}
      </Callout>
      {tax.canFlag && (
        <TeamInAustraliaFlag
          requestId={requestId}
          companyId={tax.companyId}
          deliveredToAustralia={tax.requestDeliveredToAustralia}
          companyFlagCompanyId={tax.companyFlagCompanyId}
        />
      )}
    </div>
  );
}

const CALLOUT_TONE = {
  warning: 'border-warning/30 bg-warning/10',
  destructive: 'border-destructive/30 bg-destructive/5',
} as const;

type CalloutTone = keyof typeof CALLOUT_TONE;

const CALLOUT_ICON = {
  warning: 'text-warning-strong',
  destructive: 'text-destructive',
} as const;

function Callout({
  tone,
  title,
  children,
}: Readonly<{
  tone: CalloutTone;
  title: string;
  children: React.ReactNode;
}>): React.JSX.Element {
  return (
    <div
      role="group"
      aria-label={title}
      className={`flex items-start gap-2.5 rounded-xl border px-3.5 py-3 ${CALLOUT_TONE[tone]}`}
    >
      <AlertTriangle
        className={`mt-0.5 h-4 w-4 shrink-0 ${CALLOUT_ICON[tone]}`}
        aria-hidden="true"
      />
      <div className="text-muted-foreground flex min-w-0 flex-col gap-1.5 text-[12.5px] leading-relaxed">
        <h5 className="text-foreground text-[13px] font-semibold">{title}</h5>
        {children}
      </div>
    </div>
  );
}

function TaxRow({
  label,
  value,
  mono = false,
}: Readonly<{ label: string; value: string; mono?: boolean }>): React.JSX.Element {
  return (
    <div className="flex items-start justify-between gap-3">
      <span className="text-muted-foreground shrink-0 text-[12.5px]">{label}</span>
      <span
        className={
          mono
            ? 'text-foreground min-w-0 text-right font-mono text-[12.5px] break-words tabular-nums'
            : 'text-foreground min-w-0 text-right text-[12.5px] break-words'
        }
      >
        {value}
      </span>
    </div>
  );
}
