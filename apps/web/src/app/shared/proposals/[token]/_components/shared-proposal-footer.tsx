interface SharedProposalFooterProps {
  version: number;
  expiresOn: string;
  /** A contact reading without a session: say so instead of naming the link's expiry. */
  signedOut?: boolean;
}

/**
 * Footer of the public shared proposal (BAL-386). States that the recipient is on
 * the latest version and, as a helpful fact, until when the link works. "Powered by
 * Balo" attribution — no copyable link anywhere. A contact reading with no session (`signedOut`)
 * is told so instead.
 */
export function SharedProposalFooter({
  version,
  expiresOn,
  signedOut = false,
}: Readonly<SharedProposalFooterProps>): React.JSX.Element {
  return (
    <div className="border-border text-muted-foreground flex flex-wrap justify-between gap-2 border-t px-5 py-3 text-[11.5px] sm:px-6">
      {signedOut ? (
        <span>You&apos;re reading version {version} without signing in.</span>
      ) : (
        <span>
          You&apos;re viewing the latest version (v{version}). This link works until {expiresOn}.
        </span>
      )}
      <span>
        Powered by <span className="text-foreground font-semibold">Balo</span>
      </span>
    </div>
  );
}
