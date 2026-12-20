'use client';

import { useCallback } from 'react';
import { AlertTriangle } from 'lucide-react';
import { setTaxRuleEnabledAction } from '../_actions/set-tax-rule-enabled';
import type { TaxRuleDto } from '../_lib/tax-config-types';
import { ENTITY_NAME, ruleAudience } from '../_lib/tax-config-view';
import { InlineChangePanel } from './inline-change-panel';

interface RuleToggleFormProps {
  rule: TaxRuleDto;
  onCancel: () => void;
  onDone: (message: string) => void;
}

/** Switch a rule on or off. Switching off warns that matching invoices are held, never defaulted. */
export function RuleToggleForm({
  rule,
  onCancel,
  onDone,
}: Readonly<RuleToggleFormProps>): React.JSX.Element {
  const turningOff = rule.enabled;
  const audience = ruleAudience(rule);
  const entityName = ENTITY_NAME[rule.billingEntityCode];

  const submit = useCallback(
    (reason: string) =>
      setTaxRuleEnabledAction({ ruleId: rule.id, enabled: !rule.enabled, reason }),
    [rule.id, rule.enabled]
  );

  const heldWarning = (title: string, body: string): React.JSX.Element => (
    <div
      role="note"
      className="border-warning/30 bg-warning/15 text-warning-strong flex items-start gap-2.5 rounded-lg border px-3 py-2.5"
    >
      <AlertTriangle className="mt-0.5 size-4 flex-none" aria-hidden="true" />
      <div className="text-[13px] leading-relaxed">
        <p className="font-semibold">{title}</p>
        <p>{body}</p>
      </div>
    </div>
  );

  let warn: React.JSX.Element | null = null;
  if (turningOff) {
    warn = heldWarning(
      'Invoices for these clients will be held',
      `No other ${entityName} rule covers "${audience}". While this rule is off, their invoices are held and they can't top up by hand. Automatic top-ups and end-of-call charges still go through without tax. The admin queue shows each one.`
    );
  } else if (rule.rateBps === null) {
    warn = heldWarning(
      'Invoices for these clients stay held until a rate is set',
      `This rule has no rate yet, so switching it on doesn't let "${audience}" invoices through. Set the rate first.`
    );
  }

  return (
    <InlineChangePanel
      id={`toggle-${rule.id}`}
      title={turningOff ? `Switch off: ${audience}` : `Switch on: ${audience}`}
      confirmLabel={turningOff ? 'Switch off' : 'Switch on'}
      placeholder={
        turningOff ? 'Why this rule should stop applying.' : 'Why this rule applies again.'
      }
      warn={warn}
      submit={submit}
      onCancel={onCancel}
      onDone={onDone}
    />
  );
}
