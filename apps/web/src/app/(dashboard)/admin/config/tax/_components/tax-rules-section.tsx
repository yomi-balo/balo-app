'use client';

import { useCallback } from 'react';
import { Pencil, Percent } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import { SectionCard } from '@/components/balo/section/section-states';
import type { BillingEntityDto, TaxRuleDto } from '../_lib/tax-config-types';
import { ENTITY_NAME, chargeText, ruleAudience } from '../_lib/tax-config-view';
import { isPanelOpen, type PanelControl } from './panel-state';
import { RuleEditForm } from './rule-edit-form';
import { RuleToggleForm } from './rule-toggle-form';

interface RuleRowProps {
  rule: TaxRuleDto;
  muted: boolean;
  canManage: boolean;
  control: PanelControl;
}

function RuleStatusBadge({ rule }: Readonly<{ rule: TaxRuleDto }>): React.JSX.Element | null {
  if (rule.rateBps === null) return <Badge variant="warning">Rate not set</Badge>;
  if (!rule.enabled) {
    return (
      <Badge variant="outline" className="border-destructive/25 bg-destructive/10 text-destructive">
        Off · invoices held
      </Badge>
    );
  }
  return null;
}

function RuleRow({ rule, muted, canManage, control }: Readonly<RuleRowProps>): React.JSX.Element {
  const audience = ruleAudience(rule);
  const editOpen = isPanelOpen(control, 'rule', rule.id);
  const toggleOpen = isPanelOpen(control, 'toggle', rule.id);

  const dimmed = muted || !rule.enabled;
  const handleEdit = useCallback((): void => control.toggle('rule', rule.id), [control, rule.id]);
  const handleSwitch = useCallback(
    (): void => control.toggle('toggle', rule.id),
    [control, rule.id]
  );

  return (
    <li className="py-3">
      <div data-muted={dimmed} className="flex items-start gap-3">
        <span
          aria-hidden="true"
          className="bg-muted text-muted-foreground flex h-8 w-8 flex-none items-center justify-center rounded-lg"
        >
          <Percent className="h-4 w-4" />
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span
              className={
                dimmed
                  ? 'text-muted-foreground text-sm font-semibold'
                  : 'text-foreground text-sm font-semibold'
              }
            >
              {audience}
            </span>
            <RuleStatusBadge rule={rule} />
          </div>
          <p className="text-muted-foreground mt-0.5 text-xs [overflow-wrap:anywhere]">
            {chargeText(rule)}
            {rule.invoiceNote !== null && ` · Invoice note: "${rule.invoiceNote}"`}
          </p>
        </div>
        <div className="flex flex-none items-center gap-2">
          {canManage && (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={handleEdit}
              aria-expanded={editOpen}
              aria-label={`Edit ${audience}, ${ENTITY_NAME[rule.billingEntityCode]}`}
              className="min-h-[44px] gap-1.5 md:min-h-0"
            >
              <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
              Edit
            </Button>
          )}
          <span className="flex min-h-[44px] min-w-[44px] items-center justify-center">
            <Switch
              checked={rule.enabled}
              onCheckedChange={handleSwitch}
              disabled={!canManage}
              aria-label={`${audience}, ${ENTITY_NAME[rule.billingEntityCode]}`}
            />
          </span>
        </div>
      </div>
      {editOpen && <RuleEditForm rule={rule} onCancel={control.close} onDone={control.done} />}
      {toggleOpen && <RuleToggleForm rule={rule} onCancel={control.close} onDone={control.done} />}
    </li>
  );
}

interface TaxRulesSectionProps {
  entities: readonly BillingEntityDto[];
  rules: readonly TaxRuleDto[];
  canManage: boolean;
  control: PanelControl;
}

/** The tax each company adds, grouped by company. A company that is off is muted, not hidden. */
export function TaxRulesSection({
  entities,
  rules,
  canManage,
  control,
}: Readonly<TaxRulesSectionProps>): React.JSX.Element {
  return (
    <SectionCard
      title="Tax rules"
      description="The tax each company adds, by where the client is. Change a rule's name, rate or invoice note, or switch it off."
    >
      {entities.map((entity) => {
        const muted = entity.status !== 'active';
        return (
          <div key={entity.id} className="not-first:mt-5">
            <h3 className="text-foreground mb-1 flex flex-wrap items-center gap-2 text-sm font-semibold">
              {entity.displayName}
              {muted && (
                <Badge variant="outline" className="bg-muted text-muted-foreground">
                  Off · applies once switched on
                </Badge>
              )}
            </h3>
            <ul className="divide-border divide-y">
              {rules
                .filter((rule) => rule.billingEntityId === entity.id)
                .map((rule) => (
                  <RuleRow
                    key={rule.id}
                    rule={rule}
                    muted={muted}
                    canManage={canManage}
                    control={control}
                  />
                ))}
            </ul>
          </div>
        );
      })}
      <p className="text-muted-foreground mt-4 text-xs leading-relaxed">
        A client whose work is delivered to a team in Australia is flagged on their request, and
        gets GST. Other new kinds of rule need a code change.
      </p>
    </SectionCard>
  );
}
