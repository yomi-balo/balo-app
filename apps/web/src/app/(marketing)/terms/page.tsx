import type { Metadata } from 'next';
import { LegalDocumentPage } from '@/components/balo/legal/legal-document-page';
import { WEBSITE_TERMS_DOCUMENT } from '@/lib/legal/website-terms';

export const metadata: Metadata = {
  title: `${WEBSITE_TERMS_DOCUMENT.title} — Balo`,
};

/** The public website terms page, with a PDF of each published version. */
export default function Page(): React.JSX.Element {
  return <LegalDocumentPage documentKey="website-terms" />;
}
