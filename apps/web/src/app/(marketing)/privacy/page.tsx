import type { Metadata } from 'next';
import { LegalDocumentPage } from '@/components/balo/legal/legal-document-page';
import { PRIVACY_POLICY_DOCUMENT } from '@/lib/legal/privacy-policy';

export const metadata: Metadata = {
  title: `${PRIVACY_POLICY_DOCUMENT.title} — Balo`,
};

/** The public privacy policy page, with a PDF of each published version. */
export default function Page(): React.JSX.Element {
  return <LegalDocumentPage documentKey="privacy-policy" />;
}
