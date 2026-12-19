'use client';

import { useCallback } from 'react';
import { Building2, Check, Circle, Pencil } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { SectionCard } from '@/components/balo/section/section-states';
import type { BillingEntityDto } from '../_lib/tax-config-types';
import {
  activationChecklist,
  entityBadge,
  entityMetaLine,
  type EntityBadgeKind,
} from '../_lib/tax-config-view';
import { EntityActivationForm } from './entity-activation-form';
import { EntityDetailsForm } from './entity-details-form';
import { isPanelOpen, type PanelControl } from './panel-state';

const BADGE: Record<
  EntityBadgeKind,
  { label: string; className: string; variant: 'success' | 'outline' }
> = {
  active: { label: 'Active', className: '', variant: 'success' },
  ready: {
    label: 'Ready to switch on',
    className: 'border-primary/20 bg-primary/10 text-primary',
    variant: 'outline',
  },
  off: { label: 'Off', className: 'bg-muted text-muted-foreground', variant: 'outline' },
};

const ACTION_TARGET = 'min-h-[44px] md:min-h-0';

interface BillingEntityRowProps {
  entity: BillingEntityDto;
  canManage: boolean;
  control: PanelControl;
}

function BillingEntityRow({
  entity,
  canManage,
  control,
}: Readonly<BillingEntityRowProps>): React.JSX.Element {
  const badge = BADGE[entityBadge(entity)];
  const hasDetails = entity.legalName !== null;
  const isActive = entity.status === 'active';
  const detailsOpen = isPanelOpen(control, 'entity-details', entity.id);
  const onOpen = isPanelOpen(control, 'entity-on', entity.id);

  const checklistId = `entity-${entity.code}-checklist`;
  const blocked = entity.activationBlockers.length > 0;

  const toggleDetails = useCallback(
    (): void => control.toggle('entity-details', entity.id),
    [control, entity.id]
  );
  const toggleOn = useCallback(
    (): void => control.toggle('entity-on', entity.id),
    [control, entity.id]
  );

  return (
    <li className="py-3">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start">
        <div className="flex min-w-0 flex-1 items-start gap-3">
          <span
            aria-hidden="true"
            className="bg-primary/10 text-primary flex h-9 w-9 flex-none items-center justify-center rounded-lg"
          >
            <Building2 className="h-[18px] w-[18px]" />
          </span>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-foreground text-sm font-semibold">{entity.displayName}</span>
              <Badge variant={badge.variant} className={badge.className}>
                {badge.label}
              </Badge>
            </div>
            <p className="text-muted-foreground mt-0.5 text-xs [overflow-wrap:anywhere]">
              {entityMetaLine(entity)}
            </p>
            {!isActive && (
              <ul
                id={checklistId}
                aria-label="Needed before switching on"
                className="mt-2 flex flex-col gap-1"
              >
                {activationChecklist(entity).map((item) => (
                  <li
                    key={item.label}
                    data-done={item.done}
                    className="text-muted-foreground data-[done=true]:text-success-strong flex items-center gap-1.5 text-xs"
                  >
                    {item.done ? (
                      <Check className="size-3.5" aria-hidden="true" />
                    ) : (
                      <Circle className="size-3.5" aria-hidden="true" />
                    )}
                    {item.label}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
        {canManage && (
          <div className="flex flex-wrap items-center gap-1.5 pl-12 sm:flex-none sm:justify-end sm:pl-0">
            <Button
              type="button"
              size="sm"
              variant={hasDetails ? 'ghost' : 'outline'}
              onClick={toggleDetails}
              aria-expanded={detailsOpen}
              className={`gap-1.5 ${ACTION_TARGET}`}
            >
              {hasDetails && <Pencil className="h-3.5 w-3.5" aria-hidden="true" />}
              {hasDetails ? 'Edit' : 'Add details'}
              <span className="sr-only">{` ${entity.displayName}`}</span>
            </Button>
            {!isActive && (
              <Button
                type="button"
                size="sm"
                onClick={toggleOn}
                disabled={blocked}
                aria-expanded={onOpen}
                aria-describedby={blocked ? checklistId : undefined}
                className={ACTION_TARGET}
              >
                Switch on
                <span className="sr-only">{` ${entity.displayName}`}</span>
              </Button>
            )}
          </div>
        )}
      </div>
      {detailsOpen && (
        <EntityDetailsForm entity={entity} onCancel={control.close} onDone={control.done} />
      )}
      {onOpen && (
        <EntityActivationForm entity={entity} onCancel={control.close} onDone={control.done} />
      )}
    </li>
  );
}

interface BillingEntitiesSectionProps {
  entities: readonly BillingEntityDto[];
  canManage: boolean;
  control: PanelControl;
}

/** The Balo companies that send invoices: status, details, and the switch-on checklist. */
export function BillingEntitiesSection({
  entities,
  canManage,
  control,
}: Readonly<BillingEntitiesSectionProps>): React.JSX.Element {
  return (
    <SectionCard
      title="Billing companies"
      description="The Balo companies that send invoices and tax invoices."
    >
      <ul className="divide-border divide-y">
        {entities.map((entity) => (
          <BillingEntityRow
            key={entity.id}
            entity={entity}
            canManage={canManage}
            control={control}
          />
        ))}
      </ul>
    </SectionCard>
  );
}
