'use client';

import { useCallback } from 'react';
import { activateBillingEntityAction } from '../_actions/activate-billing-entity';
import { ENTITY_FORM_COPY } from '../_lib/tax-config-view';
import type { BillingEntityDto } from '../_lib/tax-config-types';
import { InlineChangePanel } from './inline-change-panel';

interface EntityActivationFormProps {
  entity: BillingEntityDto;
  onCancel: () => void;
  onDone: (message: string) => void;
}

/** "Switch on Balo IE": the confirm panel behind the Switch on button. */
export function EntityActivationForm({
  entity,
  onCancel,
  onDone,
}: Readonly<EntityActivationFormProps>): React.JSX.Element {
  const submit = useCallback(
    (reason: string) => activateBillingEntityAction({ entityId: entity.id, reason }),
    [entity.id]
  );

  return (
    <InlineChangePanel
      id={`entity-on-${entity.code}`}
      title={`Switch on ${entity.displayName}`}
      confirmLabel="Switch on"
      placeholder={ENTITY_FORM_COPY[entity.code].activatePlaceholder}
      foot={`No client moves until you point a region to ${entity.displayName}.`}
      submit={submit}
      onCancel={onCancel}
      onDone={onDone}
    >
      <p className="text-muted-foreground text-[13px] leading-relaxed">
        {`${entity.displayName} becomes available in Who bills whom. Its tax rules start applying once a region points to it.`}
      </p>
      <p className="text-muted-foreground mt-2 text-[13px] leading-relaxed">
        {`There's no way to switch ${entity.displayName} off from this page, so check its details and tax rates first.`}
      </p>
    </InlineChangePanel>
  );
}
