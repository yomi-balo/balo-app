'use client';

import { useCallback, useState } from 'react';
import { INVOICE_CURRENCIES, type InvoiceCurrency } from '@balo/shared/tax';
import { Label } from '@/components/ui/label';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { updateBillingEntityAction } from '../_actions/update-billing-entity';
import {
  ADDRESS_MAX,
  ADDRESS_REQUIRED,
  ENTITY_FORM_COPY,
  LEGAL_NAME_MAX,
  LEGAL_NAME_REQUIRED,
  TAX_NUMBER_MAX,
} from '../_lib/tax-config-view';
import type { BillingEntityDto, TaxConfigField } from '../_lib/tax-config-types';
import { InlineChangePanel } from './inline-change-panel';

type EntityField = Extract<TaxConfigField, 'legalName' | 'taxNumber' | 'address'>;
type FormField = EntityField | 'currency';
type FieldErrors = Partial<Record<FormField, string>>;

const CURRENCY_REQUIRED = 'Choose the invoice currency.';
const CURRENCY_OPTIONS: ReadonlyArray<{ value: InvoiceCurrency; label: string }> = [
  { value: 'EUR', label: 'Euro (EUR)' },
  { value: 'AUD', label: 'Australian dollar (AUD)' },
];

/** The stored currency when it is one staff can pick; `null` when the row holds anything else. */
function toInvoiceCurrency(value: string): InvoiceCurrency | null {
  return INVOICE_CURRENCIES.find((currency) => currency === value) ?? null;
}

function isEntityField(field: TaxConfigField | undefined): field is EntityField {
  return field === 'legalName' || field === 'taxNumber' || field === 'address';
}

function RequiredMark(): React.JSX.Element {
  return (
    <span aria-hidden="true" className="text-destructive">
      *
    </span>
  );
}

interface EntityDetailsFormProps {
  entity: BillingEntityDto;
  onCancel: () => void;
  onDone: (message: string) => void;
}

/** A company's legal name, tax number, invoice address and currency. No Xero (BAL-711 D4). */
export function EntityDetailsForm({
  entity,
  onCancel,
  onDone,
}: Readonly<EntityDetailsFormProps>): React.JSX.Element {
  const copy = ENTITY_FORM_COPY[entity.code];
  const [legalName, setLegalName] = useState(entity.legalName ?? '');
  const [taxNumber, setTaxNumber] = useState(entity.taxNumber ?? '');
  const [address, setAddress] = useState(entity.address ?? '');
  const [currency, setCurrency] = useState<InvoiceCurrency | null>(
    toInvoiceCurrency(entity.invoiceCurrency)
  );
  const [errors, setErrors] = useState<FieldErrors>({});
  const idBase = `details-${entity.code}`;

  const clearError = useCallback((field: FormField): void => {
    setErrors((current) =>
      current[field] === undefined ? current : { ...current, [field]: undefined }
    );
  }, []);

  const validate = useCallback((): boolean => {
    const next: FieldErrors = {};
    if (legalName.trim() === '') next.legalName = LEGAL_NAME_REQUIRED;
    if (taxNumber.trim() === '') next.taxNumber = copy.taxNumberRequired;
    if (address.trim() === '') next.address = ADDRESS_REQUIRED;
    if (currency === null) next.currency = CURRENCY_REQUIRED;
    setErrors(next);
    return Object.keys(next).length === 0;
  }, [legalName, taxNumber, address, currency, copy.taxNumberRequired]);

  const submit = useCallback(
    async (reason: string) => {
      if (currency === null) return { success: false as const, error: CURRENCY_REQUIRED };
      const result = await updateBillingEntityAction({
        entityId: entity.id,
        legalName,
        taxNumber,
        address,
        invoiceCurrency: currency,
        reason,
      });
      if (!result.success && isEntityField(result.field)) {
        const { field, error } = result;
        setErrors({ [field]: error });
      }
      return result;
    },
    [entity.id, legalName, taxNumber, address, currency]
  );

  const handleLegalName = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>): void => {
      setLegalName(event.target.value);
      clearError('legalName');
    },
    [clearError]
  );
  const handleTaxNumber = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>): void => {
      setTaxNumber(event.target.value);
      clearError('taxNumber');
    },
    [clearError]
  );
  const handleAddress = useCallback(
    (event: React.ChangeEvent<HTMLTextAreaElement>): void => {
      setAddress(event.target.value);
      clearError('address');
    },
    [clearError]
  );
  const handleCurrency = useCallback(
    (value: string): void => {
      setCurrency(toInvoiceCurrency(value));
      clearError('currency');
    },
    [clearError]
  );

  return (
    <InlineChangePanel
      id={idBase}
      title={`${entity.displayName} details`}
      confirmLabel="Save details"
      placeholder={copy.detailsPlaceholder}
      foot={`Saving details doesn't switch ${entity.displayName} on or move any client.`}
      validate={validate}
      submit={submit}
      onCancel={onCancel}
      onDone={onDone}
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label htmlFor={`${idBase}-legal`}>
            Legal name <RequiredMark />
          </Label>
          <Input
            id={`${idBase}-legal`}
            value={legalName}
            maxLength={LEGAL_NAME_MAX}
            onChange={handleLegalName}
            aria-required="true"
            aria-invalid={errors.legalName !== undefined}
            aria-describedby={errors.legalName === undefined ? undefined : `${idBase}-legal-error`}
          />
          {errors.legalName !== undefined && (
            <p id={`${idBase}-legal-error`} className="text-destructive text-xs font-medium">
              {errors.legalName}
            </p>
          )}
        </div>
        <div className="space-y-1.5">
          <Label htmlFor={`${idBase}-tax`}>
            {copy.taxNumberLabel} <RequiredMark />
          </Label>
          <Input
            id={`${idBase}-tax`}
            value={taxNumber}
            maxLength={TAX_NUMBER_MAX}
            placeholder={copy.taxNumberPlaceholder}
            onChange={handleTaxNumber}
            aria-required="true"
            aria-invalid={errors.taxNumber !== undefined}
            aria-describedby={errors.taxNumber === undefined ? undefined : `${idBase}-tax-error`}
          />
          {errors.taxNumber !== undefined && (
            <p id={`${idBase}-tax-error`} className="text-destructive text-xs font-medium">
              {errors.taxNumber}
            </p>
          )}
        </div>
      </div>
      <div className="space-y-1.5">
        <Label htmlFor={`${idBase}-address`}>
          Address on invoices <RequiredMark />
        </Label>
        <Textarea
          id={`${idBase}-address`}
          rows={2}
          value={address}
          maxLength={ADDRESS_MAX}
          onChange={handleAddress}
          aria-required="true"
          aria-invalid={errors.address !== undefined}
          aria-describedby={errors.address === undefined ? undefined : `${idBase}-address-error`}
        />
        {errors.address !== undefined && (
          <p id={`${idBase}-address-error`} className="text-destructive text-xs font-medium">
            {errors.address}
          </p>
        )}
      </div>
      <div className="space-y-1.5 sm:max-w-[calc(50%-0.375rem)]">
        <Label htmlFor={`${idBase}-currency`}>
          Invoice currency <RequiredMark />
        </Label>
        <Select value={currency ?? undefined} onValueChange={handleCurrency}>
          <SelectTrigger
            id={`${idBase}-currency`}
            className="w-full"
            aria-required="true"
            aria-invalid={errors.currency !== undefined}
            aria-describedby={
              errors.currency === undefined ? undefined : `${idBase}-currency-error`
            }
          >
            <SelectValue placeholder="Choose a currency" />
          </SelectTrigger>
          <SelectContent>
            {CURRENCY_OPTIONS.map((option) => (
              <SelectItem key={option.value} value={option.value}>
                {option.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {errors.currency !== undefined && (
          <p id={`${idBase}-currency-error`} className="text-destructive text-xs font-medium">
            {errors.currency}
          </p>
        )}
      </div>
    </InlineChangePanel>
  );
}
