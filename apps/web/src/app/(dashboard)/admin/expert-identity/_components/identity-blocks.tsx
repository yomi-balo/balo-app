import type { ReactNode, Ref } from 'react';
import { AlertTriangle, Loader2, type LucideIcon } from 'lucide-react';
import type { VariantProps } from 'class-variance-authority';
import { Button, type buttonVariants } from '@/components/ui/button';

/** A warning block that names a problem and the next step. The title is its accessible name. */
export function Attention({
  title,
  children,
  headingRef,
}: Readonly<{
  title: string;
  children?: ReactNode;
  headingRef?: Ref<HTMLHeadingElement>;
}>): React.JSX.Element {
  return (
    <div
      role="group"
      aria-label={title}
      className="border-warning/40 bg-warning/10 flex items-start gap-2.5 rounded-xl border px-3.5 py-3"
    >
      <AlertTriangle className="text-warning-strong mt-0.5 size-4 flex-none" aria-hidden="true" />
      <div className="min-w-0 space-y-1.5">
        <h3
          ref={headingRef}
          tabIndex={headingRef ? -1 : undefined}
          className="text-foreground text-[13.5px] font-semibold outline-none"
        >
          {title}
        </h3>
        <div className="text-foreground space-y-2 text-[13px] leading-relaxed [overflow-wrap:anywhere]">
          {children}
        </div>
      </div>
    </div>
  );
}

/** Term and detail rows: the profile's facts, or what a write changes. */
export function ChangeRows({
  rows,
}: Readonly<{ rows: ReadonlyArray<readonly [string, string]> }>): React.JSX.Element {
  return (
    <dl className="grid gap-2.5">
      {rows.map(([term, detail]) => (
        <div key={term} className="grid gap-0.5 sm:grid-cols-[148px_1fr] sm:gap-4">
          <dt className="text-muted-foreground text-[13px]">{term}</dt>
          <dd className="text-foreground text-[13px] leading-relaxed [overflow-wrap:anywhere]">
            {detail}
          </dd>
        </div>
      ))}
    </dl>
  );
}

interface BusyButtonProps {
  icon?: LucideIcon;
  /** This button's own request is running: shows a spinner and ignores clicks, keeping focus. */
  busy?: boolean;
  variant?: VariantProps<typeof buttonVariants>['variant'];
  /** A sibling's request is running: the button is inert. */
  disabled?: boolean;
  id?: string;
  onClick: () => void;
  children: ReactNode;
}

/** A button with a busy state. Pending presses are inert but stay focusable. */
export function BusyButton({
  icon: Icon,
  busy = false,
  variant,
  disabled,
  id,
  onClick,
  children,
}: Readonly<BusyButtonProps>): React.JSX.Element {
  const handleClick = (): void => {
    if (!busy) onClick();
  };
  return (
    <Button
      type="button"
      id={id}
      variant={variant}
      disabled={disabled}
      aria-disabled={busy}
      onClick={handleClick}
      className="gap-1.5 aria-disabled:pointer-events-none aria-disabled:opacity-50 max-[479px]:h-11"
    >
      {busy && <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />}
      {!busy && Icon && <Icon className="size-3.5" aria-hidden="true" />}
      {children}
    </Button>
  );
}
