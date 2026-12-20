import type { BillingEntityCode } from '@balo/shared/tax';

export type PanelKind = 'entity-details' | 'entity-on' | 'route' | 'rule' | 'toggle';

/** The one inline panel that may be open at a time. `to` is the company a route change targets. */
export interface OpenPanel {
  kind: PanelKind;
  id: string;
  to?: BillingEntityCode;
}

/** What the workspace hands each section so panels open, close and finish in one place. */
export interface PanelControl {
  open: OpenPanel | null;
  /** Opens the panel, or closes it when that same panel is already open. */
  toggle: (kind: PanelKind, id: string, to?: BillingEntityCode) => void;
  /** Opens the panel (replacing any other) without toggling it shut. */
  select: (kind: PanelKind, id: string, to?: BillingEntityCode) => void;
  close: () => void;
  /** A save succeeded: close the panel and show the message in the status line. */
  done: (message: string) => void;
}

export function isPanelOpen(control: PanelControl, kind: PanelKind, id: string): boolean {
  return control.open?.kind === kind && control.open.id === id;
}
