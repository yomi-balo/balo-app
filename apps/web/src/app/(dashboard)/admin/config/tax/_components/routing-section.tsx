'use client';

import { useCallback } from 'react';
import { Globe, Lock } from 'lucide-react';
import { BILLING_REGIONS, type BillingEntityCode, type BillingRegion } from '@balo/shared/tax';
import { Badge } from '@/components/ui/badge';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { SectionCard } from '@/components/balo/section/section-states';
import { setBillingRoutingAction } from '../_actions/set-billing-routing';
import type { BillingEntityDto, RoutingRowDto } from '../_lib/tax-config-types';
import { ENTITY_NAME, REGION_COPY } from '../_lib/tax-config-view';
import { InlineChangePanel } from './inline-change-panel';
import { isPanelOpen, type PanelControl } from './panel-state';

const ROUTE_PLACEHOLDER =
  'For example: Irish entity live, EU clients billed from Dublin from 1 March.';

interface RouteFormProps {
  region: BillingRegion;
  from: BillingEntityCode | null;
  to: BillingEntityCode;
  onCancel: () => void;
  onDone: (message: string) => void;
}

function RouteForm({
  region,
  from,
  to,
  onCancel,
  onDone,
}: Readonly<RouteFormProps>): React.JSX.Element {
  const submit = useCallback(
    (reason: string) => setBillingRoutingAction({ region, billingEntityCode: to, reason }),
    [region, to]
  );
  const fromName = from === null ? 'No company' : ENTITY_NAME[from];

  return (
    <InlineChangePanel
      id={`route-${region}`}
      title={`${REGION_COPY[region].label}: ${fromName} → ${ENTITY_NAME[to]}`}
      confirmLabel="Change billing company"
      placeholder={ROUTE_PLACEHOLDER}
      foot={null}
      submit={submit}
      onCancel={onCancel}
      onDone={onDone}
    >
      <dl className="grid gap-2 text-[13px] leading-relaxed">
        <div>
          <dt className="text-foreground font-semibold">Changes</dt>
          <dd className="text-muted-foreground">
            {`Proposals whose tax locks after you save, and new top-ups, are billed by ${ENTITY_NAME[to]} under its rules.`}
          </dd>
        </div>
        <div>
          <dt className="text-foreground font-semibold">Stays as it is</dt>
          <dd className="text-muted-foreground">
            Projects already locked, invoices already sent, and credit already bought.
          </dd>
        </div>
      </dl>
    </InlineChangePanel>
  );
}

interface RegionRowProps {
  region: BillingRegion;
  current: BillingEntityCode | null;
  entities: readonly BillingEntityDto[];
  canManage: boolean;
  control: PanelControl;
}

function RegionRow({
  region,
  current,
  entities,
  canManage,
  control,
}: Readonly<RegionRowProps>): React.JSX.Element {
  const copy = REGION_COPY[region];
  const heldId = `route-${region}-held`;
  const routeOpen = isPanelOpen(control, 'route', region);
  const pending = routeOpen ? (control.open?.to ?? current) : current;

  const handleChange = useCallback(
    (value: string): void => {
      const to = entities.find((entity) => entity.code === value)?.code;
      if (to === undefined) return;
      if (to === current) {
        control.close();
      } else {
        control.select('route', region, to);
      }
    },
    [entities, current, control, region]
  );

  return (
    <li className="py-3">
      <div className="flex items-center gap-3">
        <span
          aria-hidden="true"
          className="bg-primary/10 text-primary flex h-9 w-9 flex-none items-center justify-center rounded-lg"
        >
          <Globe className="h-[18px] w-[18px]" />
        </span>
        <div className="min-w-0 flex-1">
          <span className="text-foreground text-sm font-semibold">{copy.label}</span>
          <p className="text-muted-foreground mt-0.5 text-xs">{copy.sub}</p>
          {current === null && (
            <p id={heldId} className="text-warning-strong mt-1 text-xs font-medium">
              Not set. Invoices for these clients will be held until a company is chosen.
            </p>
          )}
        </div>
        <div className="flex-none">
          {copy.locked ? (
            <Badge variant="outline" className="bg-muted text-muted-foreground">
              <Lock aria-hidden="true" />
              {current === null ? 'Not set' : ENTITY_NAME[current]}
            </Badge>
          ) : (
            <Select value={pending ?? undefined} onValueChange={handleChange} disabled={!canManage}>
              <SelectTrigger
                aria-label={`Billing company for ${copy.label}`}
                aria-describedby={current === null ? heldId : undefined}
                className="min-h-[44px] w-[160px] md:min-h-0"
              >
                <SelectValue placeholder="Not set" />
              </SelectTrigger>
              <SelectContent>
                {entities.map((entity) => (
                  <SelectItem
                    key={entity.id}
                    value={entity.code}
                    disabled={entity.status !== 'active'}
                  >
                    {entity.status === 'active'
                      ? entity.displayName
                      : `${entity.displayName} (off)`}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
        </div>
      </div>
      {routeOpen && control.open?.to !== undefined && (
        <RouteForm
          region={region}
          from={current}
          to={control.open.to}
          onCancel={control.close}
          onDone={control.done}
        />
      )}
    </li>
  );
}

interface RoutingSectionProps {
  routing: readonly RoutingRowDto[];
  entities: readonly BillingEntityDto[];
  canManage: boolean;
  control: PanelControl;
}

/** Which Balo company invoices a client, by the client's region. Australia is locked. */
export function RoutingSection({
  routing,
  entities,
  canManage,
  control,
}: Readonly<RoutingSectionProps>): React.JSX.Element {
  const inactive = entities.filter((entity) => entity.status !== 'active');

  return (
    <SectionCard
      title="Who bills whom"
      description="Which company invoices a client, by where the client is based."
    >
      <ul className="divide-border divide-y">
        {BILLING_REGIONS.map((region) => (
          <RegionRow
            key={region}
            region={region}
            current={routing.find((row) => row.region === region)?.billingEntityCode ?? null}
            entities={entities}
            canManage={canManage}
            control={control}
          />
        ))}
      </ul>
      {inactive.length > 0 && (
        <p className="text-muted-foreground mt-3.5 text-xs leading-relaxed">
          {`Switch on ${inactive.map((entity) => entity.displayName).join(' and ')} to point a region to it.`}
        </p>
      )}
    </SectionCard>
  );
}
