import type { Metadata } from 'next';
import { LegalDocumentPage } from '@/components/balo/legal/legal-document-page';
import { USER_TERMS_DOCUMENT } from '@/lib/legal/user-terms';

export const metadata: Metadata = {
  title: `${USER_TERMS_DOCUMENT.title} — Balo`,
};

/** The public user terms page, with a PDF of each published version. */
export default function Page(): React.JSX.Element {
  return <LegalDocumentPage documentKey="user-terms" />;
}
