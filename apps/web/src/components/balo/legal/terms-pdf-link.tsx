'use client';

import type { ReactNode } from 'react';
import type { LegalAnalyticsDocument, ProjectTermsPdfSurface } from '@balo/analytics/events';
import { track, LEGAL_EVENTS, PROJECT_EVENTS } from '@/lib/analytics';

/** Exactly one of `surface` (the Projects MSA) or `document` (any other legal document). */
type TermsPdfLinkTracking =
  | { surface: ProjectTermsPdfSurface; document?: never }
  | { document: LegalAnalyticsDocument; surface?: never };

type TermsPdfLinkProps = TermsPdfLinkTracking & {
  href: string;
  version: string;
  /** `download` saves the file; `new_tab` opens it in the browser's PDF viewer. */
  mode: 'download' | 'new_tab';
  className?: string;
  children: ReactNode;
};

/** A link to a frozen legal-document PDF that records the click. */
export function TermsPdfLink({
  href,
  version,
  surface,
  document,
  mode,
  className,
  children,
}: Readonly<TermsPdfLinkProps>): React.JSX.Element {
  const handleClick = (): void => {
    if (document === undefined) {
      track(PROJECT_EVENTS.PROJECT_TERMS_PDF_DOWNLOADED, { version, surface });
    } else {
      track(LEGAL_EVENTS.LEGAL_PDF_DOWNLOADED, { document, version });
    }
  };

  if (mode === 'download') {
    return (
      <a href={href} download={href.split('/').pop()} onClick={handleClick} className={className}>
        {children}
      </a>
    );
  }
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      onClick={handleClick}
      className={className}
    >
      {children}
      <span className="sr-only"> (opens in a new tab)</span>
    </a>
  );
}
