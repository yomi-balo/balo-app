'use client';

import { useCallback, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import * as Sentry from '@sentry/nextjs';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { setCompanyCountryAction } from '@/lib/actions/company/set-company-country';
import { CompanyCountrySelect } from './company-country-select';

interface AddCompanyCountryButtonProps {
  companyId: string;
}

const COUNTRY_SELECT_ID = 'add-company-country';
const COUNTRY_ERROR_ID = 'add-company-country-error';
const SAVE_FAILURE_MESSAGE = 'Could not save the country. Please try again.';

/**
 * "Add country" (BAL-712, ADR-1066) — the proposal's in-place fix when a company has no
 * country, so the tax line can be worked out. Offered only to a `manage_billing` holder; the
 * action re-checks that capability, so this button is a convenience and never the gate.
 */
export function AddCompanyCountryButton({
  companyId,
}: Readonly<AddCompanyCountryButtonProps>): React.JSX.Element {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [countryCode, setCountryCode] = useState('');
  const [pending, setPending] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);

  const handleOpenChange = useCallback(
    (next: boolean): void => {
      if (pending && !next) return;
      setOpen(next);
      if (!next) {
        setCountryCode('');
        setFailure(null);
      }
    },
    [pending]
  );

  const openDialog = useCallback((): void => setOpen(true), []);
  const closeDialog = useCallback((): void => handleOpenChange(false), [handleOpenChange]);

  const handleCountryChange = useCallback((code: string): void => {
    setCountryCode(code);
    setFailure(null);
  }, []);

  const handleSave = useCallback((): void => {
    if (pending || countryCode === '') return;
    setPending(true);
    setFailure(null);

    const run = async (): Promise<void> => {
      try {
        const result = await setCompanyCountryAction({
          companyId,
          countryCode,
          source: 'proposal_prompt',
        });
        if (!result.success) {
          setFailure(result.error);
          toast.error(result.error);
          return;
        }
        toast.success('Country added');
        setOpen(false);
        setCountryCode('');
        router.refresh();
      } catch {
        setFailure(SAVE_FAILURE_MESSAGE);
        toast.error(SAVE_FAILURE_MESSAGE);
      } finally {
        setPending(false);
      }
    };
    run().catch((error: unknown) => Sentry.captureException(error));
  }, [pending, countryCode, companyId, router]);

  return (
    <>
      <Button type="button" variant="outline" size="sm" onClick={openDialog}>
        Add country
      </Button>
      <Dialog open={open} onOpenChange={handleOpenChange}>
        <DialogContent showCloseButton={!pending} className="sm:max-w-[420px]">
          <DialogHeader>
            <DialogTitle>Add your company&apos;s country</DialogTitle>
            <DialogDescription>
              Used to work out whether tax applies to your invoices.
            </DialogDescription>
          </DialogHeader>
          <div className="flex flex-col gap-2">
            <Label htmlFor={COUNTRY_SELECT_ID}>Country</Label>
            <CompanyCountrySelect
              id={COUNTRY_SELECT_ID}
              value={countryCode}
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
          </div>
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={closeDialog} disabled={pending}>
              Cancel
            </Button>
            <Button type="button" onClick={handleSave} disabled={countryCode === '' || pending}>
              {pending && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
              Save country
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
