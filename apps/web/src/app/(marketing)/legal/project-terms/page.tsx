import type { Metadata } from 'next';
import { LegalDocumentPage } from '@/components/balo/legal/legal-document-page';
import { PROJECT_TERMS_TITLE } from '@/lib/legal/project-terms';

export const metadata: Metadata = {
  title: `${PROJECT_TERMS_TITLE} — Balo`,
};

/** The public Balo Projects Master Services Agreement, with a PDF of each published version. */
export default function ProjectTermsPage(): React.JSX.Element {
  return <LegalDocumentPage documentKey="project-terms" />;
}
