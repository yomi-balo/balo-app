'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Check, ChevronLeft, Lock, Receipt } from 'lucide-react';
import { InfoNote, SectionCard, SectionError } from '@/components/balo/section/section-states';
import type { ConfigChangeDto, TaxConfigDto } from '../_lib/tax-config-types';
import { BillingEntitiesSection } from './billing-entities-section';
import { GstSummaryDownload } from './gst-summary-download';
import type { OpenPanel, PanelControl, PanelKind } from './panel-state';
import { RecentChangesSection } from './recent-changes-section';
import { RoutingSection } from './routing-section';
import { TaxRulesSection } from './tax-rules-section';

interface TaxBillingWorkspaceProps {
  /** `null` means the settings read failed; the three config sections show an error instead. */
  config: TaxConfigDto | null;
  /** `null` means the change-log read failed; only that card shows an error. */
  changes: readonly ConfigChangeDto[] | null;
  canManage: boolean;
}

/**
 * The staff Tax and billing body: billing companies, who bills whom, the tax rules and recent
 * changes. Every write is an inline panel with a reason; the only writes live in the five staff
 * Server Actions. This component owns which single panel is open and the status line.
 */
export function TaxBillingWorkspace({
  config,
  changes,
  canManage,
}: Readonly<TaxBillingWorkspaceProps>): React.JSX.Element {
  const router = useRouter();
  const [open, setOpen] = useState<OpenPanel | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [savedCount, setSavedCount] = useState(0);
  const statusRef = useRef<HTMLParagraphElement>(null);

  // The panel that saved unmounts with focus inside it; land on the status line, not <body>.
  useEffect(() => {
    if (savedCount > 0) statusRef.current?.focus();
  }, [savedCount]);

  const retry = useCallback((): void => router.refresh(), [router]);
  const close = useCallback((): void => setOpen(null), []);
  const select = useCallback((kind: PanelKind, id: string, to?: OpenPanel['to']): void => {
    setStatus(null);
    setOpen(to === undefined ? { kind, id } : { kind, id, to });
  }, []);
  const toggle = useCallback((kind: PanelKind, id: string, to?: OpenPanel['to']): void => {
    setStatus(null);
    setOpen((current) => {
      if (current?.kind === kind && current.id === id) return null;
      return to === undefined ? { kind, id } : { kind, id, to };
    });
  }, []);
  const done = useCallback((message: string): void => {
    setStatus(message);
    setOpen(null);
    setSavedCount((count) => count + 1);
  }, []);

  const control = useMemo<PanelControl>(
    () => ({ open, toggle, select, close, done }),
    [open, toggle, select, close, done]
  );

  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-4">
      <Link
        href="/admin/catalogue"
        className="text-muted-foreground hover:text-foreground focus-visible:ring-ring -ml-1 inline-flex min-h-[44px] w-fit items-center gap-1 rounded-lg text-sm transition-colors focus-visible:ring-2 focus-visible:outline-none"
      >
        <ChevronLeft className="size-4" aria-hidden="true" />
        Back to catalogue
      </Link>

      <header className="flex items-center gap-3.5">
        <span
          aria-hidden="true"
          className="bg-primary/10 text-primary flex size-11 flex-none items-center justify-center rounded-xl"
        >
          <Receipt className="size-5" />
        </span>
        <div className="min-w-0">
          <h1 className="text-foreground text-[22px] font-semibold tracking-tight">
            Tax and billing
          </h1>
          <p className="text-muted-foreground mt-1 text-[13px]">
            Which Balo company invoices each client, and the tax it adds. Changes apply to new sales
            only.
          </p>
        </div>
      </header>

      {!canManage && (
        <InfoNote icon={Lock}>
          You can see these settings. Changing them needs the Manage billing config permission.
        </InfoNote>
      )}

      <div aria-live="polite">
        {status !== null && (
          <p
            ref={statusRef}
            tabIndex={-1}
            className="text-success-strong flex items-center gap-1.5 text-sm font-medium outline-none"
          >
            <Check className="size-4 flex-none" aria-hidden="true" />
            {status}
          </p>
        )}
      </div>

      {config === null ? (
        <SectionCard title="Billing companies, routing and tax rules">
          <SectionError label="the tax and billing settings" onRetry={retry} />
        </SectionCard>
      ) : (
        <>
          <BillingEntitiesSection
            entities={config.entities}
            canManage={canManage}
            control={control}
          />
          <RoutingSection
            routing={config.routing}
            entities={config.entities}
            canManage={canManage}
            control={control}
          />
          <TaxRulesSection
            entities={config.entities}
            rules={config.rules}
            canManage={canManage}
            control={control}
          />
          {canManage && <GstSummaryDownload entities={config.entities} />}
        </>
      )}

      <RecentChangesSection changes={changes} onRetry={retry} />
    </div>
  );
}
