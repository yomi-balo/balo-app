import Link from 'next/link';
import { Download } from 'lucide-react';
import { BaloCard } from '@/components/balo/card/balo-card';
import { TermsDocument } from '@/components/balo/legal/terms-document';
import { TermsPdfLink } from '@/components/balo/legal/terms-pdf-link';
import { buttonVariants } from '@/components/ui/button';
import { legalPdfHref, legalVersions, type LegalDocumentKey } from '@/lib/legal/legal-catalog';
import { LEGAL_DOCUMENTS, getLegalDocument } from '@/lib/legal/legal-documents';
import { formatTermsDate } from '@/lib/legal/terms';
import { cn } from '@/lib/utils';

type PdfTracking =
  | { surface: 'page'; document?: never; version: string }
  | { document: Exclude<LegalDocumentKey, 'project-terms'>; surface?: never; version: string };

interface LegalDocumentPageProps {
  documentKey: LegalDocumentKey;
}

/** The public page for one legal document, with a PDF of each published version. */
export function LegalDocumentPage({
  documentKey,
}: Readonly<LegalDocumentPageProps>): React.JSX.Element {
  const doc = getLegalDocument(documentKey);
  const currentPdfHref = legalPdfHref(documentKey, doc.version);
  const earlierVersions = legalVersions(documentKey)
    .filter((entry) => entry.version !== doc.version)
    .map((entry) => entry.version)
    .sort((a, b) => b.localeCompare(a));
  const otherDocuments = LEGAL_DOCUMENTS.filter((entry) => entry.key !== documentKey);
  const tracking = (version: string): PdfTracking =>
    documentKey === 'project-terms'
      ? { surface: 'page', version }
      : { document: documentKey, version };

  return (
    <main className="mx-auto max-w-3xl px-4 py-16 sm:px-6 lg:px-8">
      <div className="mb-8 flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <h1 className="text-foreground text-3xl font-semibold">{doc.title}</h1>
        {currentPdfHref !== null && (
          <TermsPdfLink
            href={currentPdfHref}
            {...tracking(doc.version)}
            mode="download"
            className={cn(buttonVariants({ variant: 'outline' }), 'min-h-11 shrink-0 gap-2')}
          >
            <Download className="size-4" aria-hidden="true" />
            Download PDF
          </TermsPdfLink>
        )}
      </div>
      <BaloCard as="article" className="p-6 sm:p-10">
        <TermsDocument
          sections={doc.sections}
          preamble={doc.preamble}
          dateLine={doc.lastUpdatedLine}
          sectionHeadingLevel="h2"
        />
      </BaloCard>
      {earlierVersions.length > 0 && (
        <section className="mt-10 space-y-3">
          <h2 className="text-foreground text-lg font-semibold">Earlier versions</h2>
          <ul className="space-y-2">
            {earlierVersions.map((version) => {
              const href = legalPdfHref(documentKey, version);
              return href === null ? null : (
                <li key={version}>
                  <TermsPdfLink
                    href={href}
                    {...tracking(version)}
                    mode="new_tab"
                    className="text-primary inline-flex min-h-11 items-center text-sm underline-offset-4 hover:underline"
                  >
                    {`${doc.datedLabel} dated ${formatTermsDate(version)} (PDF)`}
                  </TermsPdfLink>
                </li>
              );
            })}
          </ul>
        </section>
      )}
      {otherDocuments.length > 0 && (
        <section className="mt-10 space-y-3">
          <h2 className="text-foreground text-lg font-semibold">Other legal documents</h2>
          <ul className="space-y-2">
            {otherDocuments.map((entry) => (
              <li key={entry.key}>
                <Link
                  href={entry.pagePath}
                  className="text-primary inline-flex min-h-11 items-center text-sm underline-offset-4 hover:underline"
                >
                  {entry.title}
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}
    </main>
  );
}
