'use client';

import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { BILLING_COUNTRIES } from '@/lib/billing/tax-id-labels';

interface CompanyCountrySelectProps {
  id?: string;
  value: string;
  onValueChange: (code: string) => void;
  disabled?: boolean;
  invalid?: boolean;
  required?: boolean;
  'aria-describedby'?: string;
  placeholder?: string;
}

/**
 * BAL-712 — the company-country picker, shared by onboarding, staff setup, settings and the
 * proposal's "Add country" dialog. Same list and markup as the billing-details dialog's country
 * select so the two vocabularies cannot drift.
 */
export function CompanyCountrySelect({
  id,
  value,
  onValueChange,
  disabled = false,
  invalid = false,
  required = false,
  'aria-describedby': ariaDescribedBy,
  placeholder = 'Select a country',
}: Readonly<CompanyCountrySelectProps>): React.JSX.Element {
  return (
    <Select value={value} onValueChange={onValueChange} disabled={disabled}>
      <SelectTrigger
        id={id}
        className="w-full"
        aria-invalid={invalid}
        aria-required={required || undefined}
        aria-describedby={ariaDescribedBy}
      >
        <SelectValue placeholder={placeholder} />
      </SelectTrigger>
      <SelectContent>
        {BILLING_COUNTRIES.map((country) => (
          <SelectItem key={country.code} value={country.code}>
            {country.name}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
