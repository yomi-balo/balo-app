'use client';

import { useCallback, useState } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { Loader2 } from 'lucide-react';
import * as Sentry from '@sentry/nextjs';
import { BaloCard } from '@/components/balo/card/balo-card';
import { CompanyCountrySelect } from '@/components/balo/company/company-country-select';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { billingCountryName } from '@/lib/billing/tax-id-labels';
import { setCompanyCountryAction } from '@/lib/actions/company/set-company-country';

interface CompanyProfileFormProps {
  companyId: string;
  companyName: string;
  /** The saved country, or null until one is set. */
  countryCode: string | null;
  /** The billing details' country, or null before billing details exist. It wins over the company country for tax. */
  billingCountryCode: string | null;
  /** True for a `manage_billing` holder (resolved by the page); everyone else reads it. */
  canEdit: boolean;
}

const SAVE_SUCCESS_MESSAGE = 'Country saved';
const SAVE_FAILURE_MESSAGE = "We couldn't save that. Please try again.";

const COUNTRY_ERROR_ID = 'company-profile-country-error';
const BILLING_COUNTRY_NOTE = "Your billing details' country is used to work out tax.";

function ReadOnlyCountry({
  companyName,
  countryCode,
}: Readonly<{ companyName: string; countryCode: string | null }>): React.JSX.Element {
  if (countryCode === null) {
    return (
      <p className="text-muted-foreground text-sm">
        Ask an admin of {companyName} to add its country.
      </p>
    );
  }
  return <p className="text-foreground text-sm">{billingCountryName(countryCode)}</p>;
}

/**
 * BAL-712 (decision D1) — the company profile card: the name read-only, the country editable by a
 * `manage_billing` holder. Save is solid primary and dirty-gated; a failed save never reverts the
 * draft, so a retry needs no re-selecting. The server action re-checks the capability, so
 * `canEdit` only decides what is rendered.
 */
export function CompanyProfileForm({
  companyId,
  companyName,
  countryCode,
  billingCountryCode,
  canEdit,
}: Readonly<CompanyProfileFormProps>): React.JSX.Element {
  const router = useRouter();
  const [saved, setSaved] = useState(countryCode ?? '');
  const [draft, setDraft] = useState(countryCode ?? '');
  const [pending, setPending] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);

  const canSave = draft !== '' && draft !== saved && !pending;

  const handleCountryChange = useCallback((code: string): void => {
    setDraft(code);
    setFailure(null);
  }, []);

  const runSave = useCallback(async (): Promise<void> => {
    setPending(true);
    setFailure(null);
    try {
      const result = await setCompanyCountryAction({
        companyId,
        countryCode: draft,
        source: 'settings',
      });
      if (!result.success) {
        setFailure(result.error);
        toast.error(result.error);
        return;
      }
      setSaved(draft);
      toast.success(SAVE_SUCCESS_MESSAGE);
      router.refresh();
    } catch (error) {
      Sentry.captureException(error);
      setFailure(SAVE_FAILURE_MESSAGE);
      toast.error(SAVE_FAILURE_MESSAGE);
    } finally {
      setPending(false);
    }
  }, [companyId, draft, router]);

  const handleSaveClick = useCallback((): void => {
    runSave().catch(Sentry.captureException);
  }, [runSave]);

  return (
    <BaloCard className="p-6">
      <h2 className="text-foreground text-sm font-semibold">Company profile</h2>
      <p className="text-muted-foreground mt-1 text-sm">
        Your country is used to work out tax on proposals and invoices.
      </p>

      <div className="mt-5 flex flex-col gap-5">
        <div className="flex flex-col gap-1.5">
          <p className="text-foreground text-sm font-medium">Company name</p>
          <p className="text-foreground text-sm">{companyName}</p>
        </div>

        <div className="flex flex-col gap-1.5">
          {canEdit ? (
            <>
              <Label htmlFor="company-profile-country">Country</Label>
              <CompanyCountrySelect
                id="company-profile-country"
                value={draft}
                onValueChange={handleCountryChange}
                disabled={pending}
                invalid={failure !== null}
                aria-describedby={failure === null ? undefined : COUNTRY_ERROR_ID}
              />
              {failure === null ? null : (
                <p id={COUNTRY_ERROR_ID} role="alert" className="text-destructive text-sm">
                  {failure}
                </p>
              )}
              {billingCountryCode === null ? null : (
                <p className="text-muted-foreground text-xs">{BILLING_COUNTRY_NOTE}</p>
              )}
              <div className="mt-2 flex justify-end">
                <Button type="button" onClick={handleSaveClick} disabled={!canSave}>
                  {pending ? (
                    <>
                      <Loader2 className="mr-2 size-4 animate-spin" aria-hidden="true" />
                      Saving…
                    </>
                  ) : (
                    'Save'
                  )}
                </Button>
              </div>
            </>
          ) : (
            <>
              <p className="text-foreground text-sm font-medium">Country</p>
              <ReadOnlyCountry
                companyName={companyName}
                countryCode={billingCountryCode ?? countryCode}
              />
              {billingCountryCode === null ? null : (
                <p className="text-muted-foreground text-xs">{BILLING_COUNTRY_NOTE}</p>
              )}
            </>
          )}
        </div>
      </div>
    </BaloCard>
  );
}
