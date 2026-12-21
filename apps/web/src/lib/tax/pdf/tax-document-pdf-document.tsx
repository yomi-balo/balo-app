import { Document, Page, StyleSheet, Text, View, renderToBuffer } from '@react-pdf/renderer';
import { formatInTimeZone } from 'date-fns-tz';
import { formatRatePercent } from '@balo/shared/tax';
import { formatAud } from '@/lib/credit/display-constants';
import { PDF_COLORS, PDF_TYPE } from '@/lib/project-request/proposal/pdf/pdf-theme';
import {
  ensurePdfFontsRegistered,
  PDF_FONT_FAMILY,
} from '@/lib/project-request/proposal/pdf/pdf-fonts';
import type { TaxDocumentPdfView } from './tax-document-pdf-view';

// Register Geist once at module load — the house pattern; never a silent Helvetica fallback.
ensurePdfFontsRegistered();

/**
 * BAL-714 — the tax invoice / adjustment note PDF. Its only input is a {@link TaxDocumentPdfView}
 * built from an issued row, so the seller, buyer, number and amounts printed here are exactly
 * what was issued.
 */
export interface TaxDocumentPdfDocumentProps {
  view: TaxDocumentPdfView;
}

const HEADINGS = { tax_invoice: 'Tax invoice', adjustment_note: 'Adjustment note' } as const;

const styles = StyleSheet.create({
  page: {
    fontFamily: PDF_FONT_FAMILY,
    fontSize: PDF_TYPE.body,
    color: PDF_COLORS.text,
    paddingTop: 44,
    paddingBottom: 56,
    paddingHorizontal: 48,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 18,
  },
  wordmark: { fontSize: 18, fontWeight: 700, color: PDF_COLORS.brand, letterSpacing: -0.4 },
  title: { fontSize: PDF_TYPE.title, fontWeight: 700, color: PDF_COLORS.text },
  meta: { fontSize: PDF_TYPE.small, color: PDF_COLORS.muted, marginTop: 6 },
  parties: { flexDirection: 'row', justifyContent: 'space-between', marginTop: 24 },
  party: { width: '48%' },
  partyLabel: {
    fontSize: PDF_TYPE.microLabel,
    fontWeight: 600,
    color: PDF_COLORS.faint,
    letterSpacing: 0.6,
    textTransform: 'uppercase',
    marginBottom: 4,
  },
  partyName: { fontSize: PDF_TYPE.h3, fontWeight: 600 },
  partyLine: { fontSize: PDF_TYPE.small, color: PDF_COLORS.muted, marginTop: 2 },
  lines: { marginTop: 28 },
  row: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    borderBottomWidth: 1,
    borderBottomColor: PDF_COLORS.border,
    paddingVertical: 7,
  },
  rowLabel: { fontSize: PDF_TYPE.body, color: PDF_COLORS.muted },
  rowValue: { fontSize: PDF_TYPE.body, fontWeight: 600 },
  totalRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    borderTopWidth: 2,
    borderTopColor: PDF_COLORS.text,
    marginTop: 4,
    paddingTop: 10,
  },
  totalLabel: { fontSize: PDF_TYPE.h3, fontWeight: 700 },
  totalValue: { fontSize: PDF_TYPE.money, fontWeight: 700 },
  footer: {
    position: 'absolute',
    bottom: 26,
    left: 48,
    right: 48,
    fontSize: PDF_TYPE.label,
    color: PDF_COLORS.faint,
    textAlign: 'center',
  },
});

/** "A$100.00", or "-A$100.00" for the negative amounts on an adjustment note. */
function formatSignedAud(minor: number): string {
  return minor < 0 ? `-${formatAud(-minor)}` : formatAud(minor);
}

function Party({
  label,
  name,
  lines,
}: Readonly<{ label: string; name: string; lines: readonly string[] }>): React.JSX.Element {
  return (
    <View style={styles.party}>
      <Text style={styles.partyLabel}>{label}</Text>
      <Text style={styles.partyName}>{name}</Text>
      {lines.map((line) => (
        <Text key={line} style={styles.partyLine}>
          {line}
        </Text>
      ))}
    </View>
  );
}

function AmountRow({
  label,
  value,
}: Readonly<{ label: string; value: string }>): React.JSX.Element {
  return (
    <View style={styles.row}>
      <Text style={styles.rowLabel}>{label}</Text>
      <Text style={styles.rowValue}>{value}</Text>
    </View>
  );
}

export function TaxDocumentPdfDocument({
  view,
}: Readonly<TaxDocumentPdfDocumentProps>): React.JSX.Element {
  const heading = HEADINGS[view.kind];
  const issuedOn = formatInTimeZone(view.issuedAt, view.timeZone, 'd MMMM yyyy');
  const sellerLines = [
    `ABN ${view.seller.taxNumber}`,
    ...(view.seller.address === null ? [] : [view.seller.address]),
  ];
  const buyerLines = view.buyer.taxNumber === null ? [] : [`ABN ${view.buyer.taxNumber}`];
  const total = view.sign * view.totalMinor;

  return (
    <Document title={`${heading} ${view.number}`} author="Balo">
      <Page size="A4" style={styles.page}>
        <View style={styles.header} fixed>
          <Text style={styles.wordmark}>Balo</Text>
        </View>

        <Text style={styles.title}>{heading}</Text>
        <Text style={styles.meta}>
          {view.number} · {issuedOn}
        </Text>
        {view.originalNumber === null ? null : (
          <Text style={styles.meta}>Adjusts tax invoice {view.originalNumber}</Text>
        )}
        {view.adjustmentReason === null ? null : (
          <Text style={styles.meta}>{view.adjustmentReason}</Text>
        )}

        <View style={styles.parties}>
          <Party label="From" name={view.seller.legalName} lines={sellerLines} />
          <Party label="To" name={view.buyer.legalName} lines={buyerLines} />
        </View>

        <View style={styles.lines}>
          <AmountRow
            label={view.description}
            value={formatSignedAud(view.sign * view.amountExTaxMinor)}
          />
          <AmountRow
            label={`${view.taxLabel} (${formatRatePercent(view.taxRateBps)})`}
            value={formatSignedAud(view.sign * view.taxMinor)}
          />
          <View style={styles.totalRow}>
            <Text style={styles.totalLabel}>{view.currency} total</Text>
            <Text style={styles.totalValue}>{formatSignedAud(total)}</Text>
          </View>
        </View>

        <Text style={styles.footer} fixed>
          {view.seller.legalName} · {view.number}
        </Text>
      </Page>
    </Document>
  );
}

/** Render the document to a Node Buffer. Kept `.tsx` so the Route Handler stays JSX-free. */
export function renderTaxDocumentPdfToBuffer(
  props: Readonly<TaxDocumentPdfDocumentProps>
): Promise<Buffer> {
  return renderToBuffer(<TaxDocumentPdfDocument {...props} />);
}
