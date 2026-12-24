/** Muted pill marking a brief detail as Balo's best guess that the client did not confirm. */
export function AssumedBadge(): React.JSX.Element {
  return (
    <span className="border-border text-muted-foreground inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-medium whitespace-nowrap">
      Assumed
    </span>
  );
}
