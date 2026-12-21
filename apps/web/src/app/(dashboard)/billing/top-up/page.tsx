import { creditWalletsRepository } from '@balo/db';
import { requireUser, getCompanyContext } from '@/lib/auth/session';
import { hasCapability, CAPABILITIES } from '@/lib/authz';
import { TopUpComposer } from '@/components/billing/top-up/TopUpComposer';
import { MemberWalletNudge } from '@/components/billing/top-up/MemberWalletNudge';
import type { WalletSnapshot } from '@/components/billing/top-up/types';
import { resolveTopupTaxPreview } from '@/lib/tax/topup-tax-preview';
import { resolveBuyerCurrency, resolveDisplayQuote } from '@/lib/credit/display-fx';
import {
  resolveDisplayFx,
  resolveBillingAdminLabel,
  UNPROVISIONED_WALLET,
  projectWalletSnapshot,
  walletHasEverHeldCredit,
} from '@/lib/credit/wallet-read';

/**
 * BAL-377 top-up route (ADR-1040 Lane 1). Capability-gated: a MANAGE_BILLING holder gets the
 * composer; any other company member gets the member-variant nudge surface (design "never
 * sees this screen"). Server Component — resolves session + wallet + display-FX and passes
 * only projected, serialisable snapshots to the client (never the full wallet row → no Stripe
 * customer / payment-method / mandate-ref secrets reach the client bundle).
 *
 * BAL-516 — `UNPROVISIONED_WALLET` / `projectSavedCard` / `projectWalletSnapshot` moved to
 * `@/lib/credit/wallet-read` (was a local, unexported shape here) so `/settings/billing`'s new
 * read shares one definition rather than a second copy of "is this card chargeable".
 */

export default async function TopUpPage() {
  const user = await requireUser();
  const { companyId } = await getCompanyContext();

  // AUD buyer → no indicative FX (charged in their own currency); non-AUD → fetch the quote.
  const quote = resolveDisplayQuote(resolveBuyerCurrency());
  const [canManageBilling, wallet, fx, tax] = await Promise.all([
    hasCapability(user, CAPABILITIES.MANAGE_BILLING, { companyId }),
    creditWalletsRepository.findByCompanyId(companyId),
    quote ? resolveDisplayFx(quote) : Promise.resolve(null),
    resolveTopupTaxPreview(companyId),
  ]);

  const shell = 'flex min-h-[80vh] items-start justify-center px-4 py-10';

  if (!canManageBilling) {
    const adminLabel = await resolveBillingAdminLabel(companyId);
    return (
      <div className={shell}>
        <MemberWalletNudge
          balanceMinor={wallet?.balanceMinor ?? 0}
          adminLabel={adminLabel}
          fx={fx}
          hasEverHeldCredit={walletHasEverHeldCredit(wallet)}
        />
      </div>
    );
  }

  const snapshot: WalletSnapshot =
    wallet === undefined ? UNPROVISIONED_WALLET : projectWalletSnapshot(wallet);

  return (
    <div className={shell}>
      <div className="mx-auto w-full max-w-[980px]">
        <TopUpComposer wallet={snapshot} fx={fx} tax={tax} layoutHint="wide" />
      </div>
    </div>
  );
}
