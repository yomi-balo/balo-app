import { Document, Page, StyleSheet, Text, View, renderToBuffer } from '@react-pdf/renderer';
import { PDF_COLORS, PDF_TYPE } from '@/lib/project-request/proposal/pdf/pdf-theme';
import {
  ensurePdfFontsRegistered,
  PDF_FONT_FAMILY,
} from '@/lib/project-request/proposal/pdf/pdf-fonts';
import type { LegalDocumentContent } from '../legal-catalog';
import {
  buildClauseIndex,
  clauseLabel,
  formatTermsDate,
  resolveClauseRefs,
  splitEmphasis,
  type TermsNode,
} from '../terms';

ensurePdfFontsRegistered();

// react-pdf multiplies a numeric lineHeight by the element's own fontSize (default 18pt), and nested
// bold Text inherits the raw number, so the leading is a unit string: 1.5 × the body size, in points.
const BODY_LEADING = `${PDF_TYPE.body * 1.5}pt`;

const styles = StyleSheet.create({
  page: {
    fontFamily: PDF_FONT_FAMILY,
    fontSize: PDF_TYPE.body,
    color: PDF_COLORS.text,
    paddingTop: 48,
    paddingBottom: 60,
    paddingHorizontal: 52,
  },
  title: { fontSize: PDF_TYPE.title, fontWeight: 600, marginBottom: 6 },
  dateLine: { color: PDF_COLORS.muted, marginBottom: 18 },
  sectionHeading: { fontSize: PDF_TYPE.h2, fontWeight: 600, marginTop: 14, marginBottom: 6 },
  paragraph: { marginBottom: 6, lineHeight: BODY_LEADING },
  clause: { flexDirection: 'row', marginBottom: 4 },
  label: { fontWeight: 500, lineHeight: BODY_LEADING },
  body: { flex: 1, lineHeight: BODY_LEADING },
  bold: { fontWeight: 700 },
  footer: {
    position: 'absolute',
    bottom: 28,
    left: 52,
    right: 52,
    fontSize: PDF_TYPE.label,
    color: PDF_COLORS.faint,
    textAlign: 'center',
  },
});

type ClauseIndex = ReadonlyMap<string, string>;

function labelWidth(depth: number): number {
  return depth <= 3 ? 34 : 24;
}

/**
 * Text with `**bold**` as real bold. Italic prints upright: Geist has no italic face, and a
 * `skewX` transform makes react-pdf throw (BAL-662 D15).
 */
function Emphasised({
  text,
  index,
}: Readonly<{ text: string; index: ClauseIndex }>): React.JSX.Element {
  let offset = 0;
  const parts = splitEmphasis(resolveClauseRefs(text, index)).map((run) => {
    const key = `${offset}-${run.text}`;
    offset += run.text.length;
    return run.emphasis === 'bold' ? (
      <Text key={key} style={styles.bold}>
        {run.text}
      </Text>
    ) : (
      run.text
    );
  });
  return <>{parts}</>;
}

function Clause({
  node,
  path,
  index,
}: Readonly<{ node: TermsNode; path: readonly number[]; index: ClauseIndex }>): React.JSX.Element {
  const label = clauseLabel(path);
  return (
    <View>
      {/* A clause's own text is at most about ten lines, so it moves whole rather than leave its label behind. */}
      <View style={styles.clause} wrap={false}>
        <Text style={[styles.label, { width: labelWidth(path.length) }]}>{label}</Text>
        <Text style={styles.body}>
          <Emphasised text={node.text} index={index} />
        </Text>
      </View>
      {node.children ? (
        <View style={{ marginLeft: labelWidth(path.length) }}>
          {node.children.map((child, position) => (
            <Clause
              key={clauseLabel([...path, position + 1])}
              node={child}
              path={[...path, position + 1]}
              index={index}
            />
          ))}
        </View>
      ) : null}
      {node.after === undefined ? null : (
        <Text style={[styles.paragraph, { marginLeft: labelWidth(path.length) }]}>
          <Emphasised text={node.after} index={index} />
        </Text>
      )}
    </View>
  );
}

export function LegalPdfDocument({
  doc,
}: Readonly<{ doc: LegalDocumentContent }>): React.JSX.Element {
  const index = buildClauseIndex(doc.sections);
  return (
    <Document title={doc.title}>
      <Page size="A4" style={styles.page} wrap>
        <Text style={styles.title}>{doc.title}</Text>
        <Text style={styles.dateLine}>
          {splitEmphasis(doc.lastUpdatedLine)
            .map((run) => run.text)
            .join('')}
        </Text>
        {(doc.preamble ?? []).map((paragraph) => (
          <Text key={paragraph} style={styles.paragraph}>
            <Emphasised text={paragraph} index={index} />
          </Text>
        ))}
        {doc.sections.map((section, sectionPosition) => (
          <View key={section.id}>
            <Text style={styles.sectionHeading}>{`${sectionPosition + 1}. ${section.title}`}</Text>
            {(section.intro ?? []).map((paragraph) => (
              <Text key={paragraph} style={styles.paragraph}>
                <Emphasised text={paragraph} index={index} />
              </Text>
            ))}
            {section.clauses.map((clause, position) => (
              <Clause
                key={clauseLabel([sectionPosition + 1, position + 1])}
                node={clause}
                path={[sectionPosition + 1, position + 1]}
                index={index}
              />
            ))}
          </View>
        ))}
        <Text
          style={styles.footer}
          fixed
          render={({ pageNumber, totalPages }: { pageNumber: number; totalPages: number }) =>
            `${doc.title} · ${formatTermsDate(doc.version)} · Page ${pageNumber} of ${totalPages}`
          }
        />
      </Page>
    </Document>
  );
}

export function renderLegalPdfToBuffer(doc: LegalDocumentContent): Promise<Buffer> {
  return renderToBuffer(<LegalPdfDocument doc={doc} />);
}
