'use client';

import { track, LEGAL_EVENTS } from '@/lib/analytics';
import { LEGAL_DOCUMENT_META } from '@/lib/legal/legal-catalog';

const LINK_CLASS =
  'text-foreground hover:text-primary focus-visible:ring-ring rounded-sm underline underline-offset-2 transition-colors focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:outline-none';

/** The consent sentence under the sign-in and sign-up forms; each link opens its document in a new tab. */
export function LegalConsentLine(): React.JSX.Element {
  return (
    <p className="text-muted-foreground mt-2 text-center text-xs leading-relaxed">
      By continuing, you agree to the{' '}
      <a
        href={LEGAL_DOCUMENT_META['user-terms'].pagePath}
        target="_blank"
        rel="noopener noreferrer"
        className={LINK_CLASS}
        onClick={() =>
          track(LEGAL_EVENTS.LEGAL_DOCUMENT_OPENED, {
            document: 'user-terms',
            surface: 'auth_modal',
          })
        }
      >
        {'Terms & Conditions'}
        <span className="sr-only">{' (opens in a new tab)'}</span>
      </a>{' '}
      and{' '}
      <a
        href={LEGAL_DOCUMENT_META['privacy-policy'].pagePath}
        target="_blank"
        rel="noopener noreferrer"
        className={LINK_CLASS}
        onClick={() =>
          track(LEGAL_EVENTS.LEGAL_DOCUMENT_OPENED, {
            document: 'privacy-policy',
            surface: 'auth_modal',
          })
        }
      >
        {'Privacy Policy'}
        <span className="sr-only">{' (opens in a new tab)'}</span>
      </a>
      .
    </p>
  );
}
