'use client';

import { useCallback, useMemo, useState } from 'react';
import { bpsToPercentInput, parseRatePercent } from '@balo/shared/tax';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { updateTaxRuleAction } from '../_actions/update-tax-rule';
import type { TaxRuleDto } from '../_lib/tax-config-types';
import {
  ENTITY_NAME,
  INVOICE_NOTE_MAX,
  LABEL_REQUIRED_ERROR,
  RATE_ERROR,
  RATE_INPUT_MAX,
  TAX_LABEL_MAX,
  chargeText,
  ruleAudience,
} from '../_lib/tax-config-view';
import { InlineChangePanel } from './inline-change-panel';

interface RuleEditFormProps {
  rule: TaxRuleDto;
  onCancel: () => void;
  onDone: (message: string) => void;
}

/** Edit one rule's tax name, rate and invoice note, with a before → after line once it differs. */
export function RuleEditForm({
  rule,
  onCancel,
  onDone,
}: Readonly<RuleEditFormProps>): React.JSX.Element {
  const [label, setLabel] = useState(rule.taxLabel);
  const [rate, setRate] = useState(rule.rateBps === null ? '' : bpsToPercentInput(rule.rateBps));
  const [note, setNote] = useState(rule.invoiceNote ?? '');
  const [rateError, setRateError] = useState<string | null>(null);
  const [labelError, setLabelError] = useState<string | null>(null);
  const idBase = `rule-${rule.id}`;

  const parsedBps = useMemo(() => parseRatePercent(rate), [rate]);
  const after = { taxLabel: label.trim(), rateBps: parsedBps };
  const chargeChanged = after.taxLabel !== rule.taxLabel || parsedBps !== rule.rateBps;
  const noteChanged = note.trim() !== (rule.invoiceNote ?? '');

  const validate = useCallback((): boolean => {
    const badRate = parsedBps === null;
    const badLabel = parsedBps !== null && parsedBps > 0 && label.trim() === '';
    setRateError(badRate ? RATE_ERROR : null);
    setLabelError(badLabel ? LABEL_REQUIRED_ERROR : null);
    return !badRate && !badLabel;
  }, [parsedBps, label]);

  const submit = useCallback(
    async (reason: string) => {
      const result = await updateTaxRuleAction({
        ruleId: rule.id,
        taxLabel: label,
        ratePercent: rate,
        invoiceNote: note,
        reason,
      });
      if (!result.success) {
        if (result.field === 'ratePercent') setRateError(result.error);
        if (result.field === 'taxLabel') setLabelError(result.error);
      }
      return result;
    },
    [rule.id, label, rate, note]
  );

  const handleLabel = useCallback((event: React.ChangeEvent<HTMLInputElement>): void => {
    setLabel(event.target.value);
    setLabelError(null);
  }, []);
  const handleRate = useCallback((event: React.ChangeEvent<HTMLInputElement>): void => {
    setRate(event.target.value);
    setRateError(null);
  }, []);
  const handleNote = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>): void => setNote(event.target.value),
    []
  );

  return (
    <InlineChangePanel
      id={idBase}
      title={`${ENTITY_NAME[rule.billingEntityCode]} · ${ruleAudience(rule)}`}
      confirmLabel="Save rule"
      placeholder="For example: GST rate changed by law from 1 July."
      validate={validate}
      submit={submit}
      onCancel={onCancel}
      onDone={onDone}
    >
      <div className="grid gap-3 sm:grid-cols-3">
        <div className="space-y-1.5">
          <Label htmlFor={`${idBase}-label`}>Tax name</Label>
          <Input
            id={`${idBase}-label`}
            value={label}
            maxLength={TAX_LABEL_MAX}
            onChange={handleLabel}
            aria-invalid={labelError !== null}
            aria-describedby={labelError === null ? undefined : `${idBase}-label-error`}
          />
          {labelError !== null && (
            <p id={`${idBase}-label-error`} className="text-destructive text-xs font-medium">
              {labelError}
            </p>
          )}
        </div>
        <div className="space-y-1.5">
          <Label htmlFor={`${idBase}-rate`}>Rate</Label>
          <div className="flex items-center gap-1.5">
            <Input
              id={`${idBase}-rate`}
              inputMode="decimal"
              value={rate}
              maxLength={RATE_INPUT_MAX}
              placeholder="0"
              onChange={handleRate}
              aria-invalid={rateError !== null}
              aria-describedby={rateError === null ? undefined : `${idBase}-rate-error`}
              className="tabular-nums"
            />
            <span aria-hidden="true" className="text-muted-foreground text-sm">
              %
            </span>
          </div>
          {rateError !== null && (
            <p id={`${idBase}-rate-error`} className="text-destructive text-xs font-medium">
              {rateError}
            </p>
          )}
        </div>
        <div className="space-y-1.5">
          <Label htmlFor={`${idBase}-note`}>Invoice note</Label>
          <Input
            id={`${idBase}-note`}
            value={note}
            maxLength={INVOICE_NOTE_MAX}
            placeholder="Optional"
            onChange={handleNote}
          />
        </div>
      </div>
      {chargeChanged && parsedBps !== null && (
        <p className="text-foreground flex flex-wrap items-center gap-2 text-[13px]">
          <span className="sr-only">Currently </span>
          <s className="text-muted-foreground">{chargeText(rule)}</s>
          <span aria-hidden="true">→</span>
          <span className="sr-only">Will become </span>
          <b>{chargeText({ taxLabel: after.taxLabel, rateBps: parsedBps })}</b>
        </p>
      )}
      {noteChanged && (
        <p className="text-foreground text-[13px]">
          {note.trim() === ''
            ? 'The invoice note will be removed.'
            : 'The invoice note will change.'}
        </p>
      )}
    </InlineChangePanel>
  );
}
