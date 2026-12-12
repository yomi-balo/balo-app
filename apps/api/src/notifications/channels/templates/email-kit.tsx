import type { CSSProperties, ReactElement, ReactNode } from 'react';
import {
  Body,
  Button,
  Column,
  Container,
  Head,
  Heading,
  Html,
  Img,
  Link,
  Preview,
  Row,
  Section,
  Text,
} from '@react-email/components';
import { sanitizeNoteHtml } from './sanitize-note-html.js';

/**
 * The Balo email kit: one shared frame ("Record") and block set. Colours are hard-coded hex
 * converted from the `:root` tokens in `apps/web/src/app/globals.css`, because email clients
 * cannot read CSS variables or oklch() and Outlook ignores rgba().
 */
export const emailColors = {
  page: '#F1F5F9',
  panel: '#FFFFFF',
  border: '#E1E7EF',
  text: '#0F1729',
  textMuted: '#64758B',
  textOnPage: '#55647A',
  primary: '#0C64F4',
  primaryText: '#FFFFFF',
  pdfBadge: '#B42318',
  textSecondary: '#334155',
} as const;

export const noticeTones = {
  neutral: { bg: '#F1F5F9', border: '#E1E7EF', heading: '#0F1729' },
  info: { bg: '#E6F3FB', border: '#B2DCF3', heading: '#0063AB' },
  success: { bg: '#E8F6ED', border: '#B9E3C8', heading: '#00751C' },
  attention: { bg: '#FEF5E6', border: '#FCE2B5', heading: '#954500' },
} as const;

export type NoticeTone = keyof typeof noticeTones;

export interface MeetingDateParts {
  readonly monthYear: string;
  readonly day: string;
  readonly weekday: string;
  readonly time: string;
  readonly zone: string;
}

export interface FactRow {
  readonly label: string;
  readonly value: string;
  readonly details?: readonly string[];
}

export type FactRowsProps =
  | { readonly layout: 'stacked'; readonly rows: readonly FactRow[] }
  | { readonly layout?: 'columns'; readonly rows: readonly [FactRow, FactRow, ...FactRow[]] };

const fontStack =
  "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif";

const styles = {
  body: { backgroundColor: emailColors.page, margin: 0, padding: 0, fontFamily: fontStack },
  page: { backgroundColor: emailColors.page, width: '100%' },
  container: { maxWidth: '600px', margin: '0 auto', padding: '40px 20px 36px' },
  panel: {
    backgroundColor: emailColors.panel,
    border: `1px solid ${emailColors.border}`,
    borderRadius: '14px',
    padding: '36px 40px 40px',
  },
  wordmark: {
    display: 'block',
    border: 0,
    color: '#220066',
    fontFamily: fontStack,
    fontSize: '22px',
    fontWeight: 700,
    lineHeight: '38px',
  },
  title: {
    margin: '28px 0 0',
    fontSize: '22px',
    lineHeight: '30px',
    fontWeight: 600,
    letterSpacing: '-0.01em',
    color: emailColors.text,
  },
  lead: { margin: '6px 0 0', fontSize: '15px', lineHeight: '24px', color: emailColors.textMuted },
  greeting: {
    margin: '20px 0 0',
    fontSize: '15px',
    lineHeight: '24px',
    fontWeight: 500,
    color: emailColors.text,
  },
  paragraph: { margin: '10px 0 0', fontSize: '15px', lineHeight: '24px', color: emailColors.text },
  facts: {
    margin: '24px 0 0',
    border: `1px solid ${emailColors.border}`,
    borderRadius: '10px',
    borderCollapse: 'separate',
  },
  factLabel: {
    width: '104px',
    padding: '14px 0 14px 16px',
    fontSize: '14px',
    lineHeight: '22px',
    color: emailColors.textMuted,
    verticalAlign: 'top',
  },
  factValue: {
    padding: '14px 16px',
    fontSize: '14px',
    lineHeight: '22px',
    fontWeight: 500,
    color: emailColors.text,
    verticalAlign: 'top',
  },
  factStack: { padding: '12px 16px' },
  factStackLabel: {
    margin: 0,
    fontSize: '13px',
    lineHeight: '20px',
    color: emailColors.textMuted,
  },
  factStackValue: {
    margin: '2px 0 0',
    fontSize: '14px',
    lineHeight: '22px',
    fontWeight: 500,
    color: emailColors.text,
  },
  tile: {
    width: '76px',
    border: `1px solid ${emailColors.border}`,
    borderRadius: '10px',
    borderCollapse: 'separate',
    textAlign: 'center',
  },
  tileMonth: {
    backgroundColor: emailColors.primary,
    color: emailColors.primaryText,
    borderRadius: '9px 9px 0 0',
    fontSize: '12px',
    lineHeight: '22px',
    fontWeight: 600,
  },
  tileDay: {
    padding: '6px 0 0',
    fontSize: '26px',
    lineHeight: '30px',
    fontWeight: 600,
    color: emailColors.text,
  },
  tileWeekday: {
    padding: '0 0 8px',
    fontSize: '12px',
    lineHeight: '16px',
    color: emailColors.textMuted,
  },
  meetingLine: { margin: 0, fontSize: '15px', lineHeight: '22px', color: emailColors.text },
  notice: { margin: '16px 0 0', borderRadius: '10px', padding: '14px 16px' },
  noticeHeading: { margin: '0 0 2px', fontSize: '14px', lineHeight: '22px', fontWeight: 600 },
  noticeText: { margin: 0, fontSize: '14px', lineHeight: '22px', color: emailColors.text },
  buttonBase: {
    display: 'block',
    boxSizing: 'border-box',
    width: '100%',
    borderRadius: '8px',
    fontSize: '15px',
    lineHeight: '20px',
    fontWeight: 600,
    textAlign: 'center',
    textDecoration: 'none',
  },
  smallNote: {
    margin: '20px 0 0',
    fontSize: '13px',
    lineHeight: '20px',
    color: emailColors.textMuted,
  },
  factHead: { backgroundColor: emailColors.page },
  factHeadValue: { fontWeight: 600 },
  attach: {
    margin: '16px 0 0',
    backgroundColor: emailColors.page,
    border: `1px solid ${emailColors.border}`,
    borderRadius: '10px',
    borderCollapse: 'separate',
  },
  attachIconCell: { width: '54px', padding: '14px 0 14px 16px', verticalAlign: 'middle' },
  attachIcon: {
    width: '40px',
    height: '48px',
    backgroundColor: emailColors.panel,
    border: `1px solid ${emailColors.border}`,
    borderRadius: '6px',
    fontSize: '11px',
    lineHeight: '48px',
    fontWeight: 700,
    letterSpacing: '0.04em',
    color: emailColors.pdfBadge,
    textAlign: 'center',
  },
  attachTextCell: { padding: '14px 16px 14px 14px', verticalAlign: 'middle' },
  attachTitle: { margin: 0, fontSize: '14px', lineHeight: '22px', fontWeight: 600 },
  attachFile: {
    margin: 0,
    fontSize: '13px',
    lineHeight: '20px',
    fontWeight: 500,
    color: emailColors.textSecondary,
  },
  attachBody: {
    margin: 0,
    fontSize: '13px',
    lineHeight: '20px',
    color: emailColors.textOnPage,
  },
  footer: { padding: '24px 40px 0' },
  footerText: {
    margin: '0 0 6px',
    fontSize: '13px',
    lineHeight: '20px',
    color: emailColors.textOnPage,
  },
  footerLink: { color: emailColors.primary, textDecoration: 'underline' },
  footerLegalLink: { color: emailColors.textOnPage, textDecoration: 'underline' },
} satisfies Record<string, CSSProperties>;

const mobileStyles = `
  @media only screen and (max-width: 480px) {
    .balo-container { padding: 20px 12px 28px !important; }
    .balo-panel { padding: 28px 22px 30px !important; }
    .balo-footer { padding: 20px 22px 0 !important; }
    .balo-bleed { margin-left: -22px !important; margin-right: -22px !important; }
    .balo-fact-label { display: block !important; width: 100% !important; box-sizing: border-box !important; padding: 12px 16px 0 !important; font-size: 13px !important; line-height: 20px !important; }
    .balo-fact-value { display: block !important; width: 100% !important; box-sizing: border-box !important; padding: 2px 16px 12px !important; border-top: 0 !important; }
  }
`;

interface EmailShellProps {
  readonly previewText: string;
  readonly baseUrl: string;
  readonly supportPrefix?: string;
  /** Replaces the whole "Questions? Reply to this email or reach us at support" sentence. */
  readonly supportLine?: string;
  readonly children: ReactNode;
}

/**
 * Wraps every kit email: page colour, 600px container, white panel (wordmark + children), then
 * the footer on the page colour. The logo URL comes from `baseUrl` only.
 */
export function EmailShell({
  previewText,
  baseUrl,
  supportPrefix = 'Questions?',
  supportLine,
  children,
}: Readonly<EmailShellProps>): ReactElement {
  return (
    <Html lang="en" dir="ltr">
      <Head>
        <meta name="color-scheme" content="light" />
        <meta name="supported-color-schemes" content="light" />
        <style>{mobileStyles}</style>
      </Head>
      <Preview>{previewText}</Preview>
      <Body style={styles.body}>
        <Section style={styles.page}>
          <Container className="balo-container" style={styles.container}>
            <Section className="balo-panel" style={styles.panel}>
              <Img
                src={`${baseUrl}/brand/balo-wordmark.png`}
                width="80"
                height="38"
                alt="Balo"
                style={styles.wordmark}
              />
              {children}
            </Section>

            <Section className="balo-footer" style={styles.footer}>
              <Text style={styles.footerText}>
                {supportLine ?? (
                  <>
                    {supportPrefix} Reply to this email or reach us at{' '}
                    <Link href="mailto:support@getbalo.com" style={styles.footerLink}>
                      support@getbalo.com
                    </Link>
                    .
                  </>
                )}
              </Text>
              <Text style={styles.footerText}>
                © {new Date().getFullYear()} Balo Technologies Pty Ltd · Melbourne, Australia
              </Text>
              <Text style={{ ...styles.footerText, margin: 0 }}>
                <Link href={`${baseUrl}/legal/privacy`} style={styles.footerLegalLink}>
                  Privacy Policy
                </Link>
                {'   '}
                <Link href={`${baseUrl}/legal/terms`} style={styles.footerLegalLink}>
                  Terms of Service
                </Link>
              </Text>
            </Section>
          </Container>
        </Section>
      </Body>
    </Html>
  );
}

interface ChildrenProps {
  readonly children: ReactNode;
}

/** The email's one heading: a plain statement of what happened. */
export function Title({ children }: Readonly<ChildrenProps>): ReactElement {
  return (
    <Heading as="h1" style={styles.title}>
      {children}
    </Heading>
  );
}

/** Optional muted line under the title. */
export function Lead({ children }: Readonly<ChildrenProps>): ReactElement {
  return <Text style={styles.lead}>{children}</Text>;
}

export function Greeting({ firstName }: Readonly<{ firstName: string }>): ReactElement {
  return <Text style={styles.greeting}>Hi {firstName},</Text>;
}

export function Paragraph({ children }: Readonly<ChildrenProps>): ReactElement {
  return <Text style={styles.paragraph}>{children}</Text>;
}

/** Small muted text under the buttons, for housekeeping. */
export function SmallNote({ children }: Readonly<ChildrenProps>): ReactElement {
  return <Text style={styles.smallNote}>{children}</Text>;
}

/**
 * Labelled facts in a bordered box. Never put a fee or margin here (fee concealment).
 *
 * `columns` (default) puts the label left and the value right and needs two or more rows; on a
 * phone the cells stack through the media query in `EmailShell`. `stacked` puts the label above
 * the value at every width, for one fact or a long free-text value.
 */
export function FactRows({ rows, layout = 'columns' }: Readonly<FactRowsProps>): ReactElement {
  return (
    <Section style={styles.facts}>
      {rows.map((row, index) => {
        const divider: CSSProperties =
          index === 0 ? {} : { borderTop: `1px solid ${emailColors.border}` };
        const detailLines = (row.details ?? []).map((line) => (
          <Text key={line} style={styles.factStackLabel}>
            {line}
          </Text>
        ));

        if (layout === 'stacked') {
          return (
            <Row key={row.label}>
              <Column style={{ ...styles.factStack, ...divider }}>
                <Text style={styles.factStackLabel}>{row.label}</Text>
                <Text style={styles.factStackValue}>{row.value}</Text>
                {detailLines}
              </Column>
            </Row>
          );
        }
        return (
          <Row key={row.label}>
            <Column className="balo-fact-label" style={{ ...styles.factLabel, ...divider }}>
              <div>{row.label}</div>
            </Column>
            <Column className="balo-fact-value" style={{ ...styles.factValue, ...divider }}>
              <div>{row.value}</div>
              {detailLines}
            </Column>
          </Row>
        );
      })}
    </Section>
  );
}

type MeetingBlockProps = MeetingDateParts & { readonly venue?: string };

/**
 * Date tile, time and venue for a meeting email. All five strings must be formatted in one
 * explicit time zone, never the worker's own; `zone` names it for the reader.
 */
export function MeetingBlock({
  monthYear,
  day,
  weekday,
  time,
  zone,
  venue = 'Video call in Balo',
}: Readonly<MeetingBlockProps>): ReactElement {
  return (
    <Section style={{ margin: '20px 0 0' }}>
      <Row>
        <Column style={{ width: '94px', verticalAlign: 'middle' }}>
          <table role="presentation" width="76" cellPadding={0} cellSpacing={0} style={styles.tile}>
            <tbody>
              <tr>
                <td style={styles.tileMonth}>
                  <div>{monthYear}</div>
                </td>
              </tr>
              <tr>
                <td style={styles.tileDay}>
                  <div>{day}</div>
                </td>
              </tr>
              <tr>
                <td style={styles.tileWeekday}>
                  <div>{weekday}</div>
                </td>
              </tr>
            </tbody>
          </table>
        </Column>
        <Column style={{ verticalAlign: 'middle' }}>
          <Text style={{ ...styles.meetingLine, fontWeight: 600 }}>{time}</Text>
          <Text style={styles.meetingLine}>{zone}</Text>
          <Text style={{ ...styles.meetingLine, color: emailColors.textMuted }}>{venue}</Text>
        </Column>
      </Row>
    </Section>
  );
}

interface NoticeProps {
  readonly tone?: NoticeTone;
  readonly heading?: string;
  readonly children: ReactNode;
}

/** A tinted box for one thing the reader should not miss. No emoji in the heading. */
export function Notice({
  tone = 'neutral',
  heading,
  children,
}: Readonly<NoticeProps>): ReactElement {
  const palette = noticeTones[tone];
  return (
    <Section
      style={{
        ...styles.notice,
        backgroundColor: palette.bg,
        border: `1px solid ${palette.border}`,
      }}
    >
      {heading ? (
        <Text style={{ ...styles.noticeHeading, color: palette.heading }}>{heading}</Text>
      ) : null}
      <div style={styles.noticeText}>{children}</div>
    </Section>
  );
}

interface SummaryBoxProps {
  readonly heading: FactRow;
  readonly rows: readonly FactRow[];
}

/**
 * A bordered summary: a shaded heading row, then labelled rows, stacked at every width. Never put
 * a fee or margin here (fee concealment).
 */
export function SummaryBox({ heading, rows }: Readonly<SummaryBoxProps>): ReactElement {
  return (
    <Section style={styles.facts}>
      {[heading, ...rows].map((row, index) => (
        <Row key={row.label}>
          <Column
            style={{
              ...styles.factStack,
              ...(index === 0 ? styles.factHead : { borderTop: `1px solid ${emailColors.border}` }),
            }}
          >
            <Text style={styles.factStackLabel}>{row.label}</Text>
            <Text
              style={{ ...styles.factStackValue, ...(index === 0 ? styles.factHeadValue : {}) }}
            >
              {row.value}
            </Text>
          </Column>
        </Row>
      ))}
    </Section>
  );
}

interface AttachmentTileProps {
  readonly title: string;
  readonly fileName: string;
  readonly body: string;
}

/** The "PDF is attached" tile: a small PDF mark beside a title, the file name and one hint line. */
export function AttachmentTile({
  title,
  fileName,
  body,
}: Readonly<AttachmentTileProps>): ReactElement {
  return (
    <Section style={styles.attach}>
      <Row>
        <Column style={styles.attachIconCell}>
          <div style={styles.attachIcon}>PDF</div>
        </Column>
        <Column style={styles.attachTextCell}>
          <Text style={styles.attachTitle}>{title}</Text>
          <Text style={styles.attachFile}>{fileName}</Text>
          <Text style={styles.attachBody}>{body}</Text>
        </Column>
      </Row>
    </Section>
  );
}

interface RichTextNoticeProps {
  readonly heading: string;
  /** HTML from the publisher; re-sanitised here because it renders as markup. */
  readonly html: string;
}

/**
 * A neutral Notice whose body is rich-text HTML (bold, italic, lists, links). The publisher
 * sanitises it before the queue and this component sanitises it again with the same allow-list,
 * so a hostile payload never reaches the rendered email.
 */
export function RichTextNotice({ heading, html }: Readonly<RichTextNoticeProps>): ReactElement {
  const palette = noticeTones.neutral;
  return (
    <Section
      style={{
        ...styles.notice,
        backgroundColor: palette.bg,
        border: `1px solid ${palette.border}`,
      }}
    >
      <Text style={{ ...styles.noticeHeading, color: palette.heading }}>{heading}</Text>
      <div style={styles.noticeText} dangerouslySetInnerHTML={{ __html: sanitizeNoteHtml(html) }} />
    </Section>
  );
}

interface ButtonProps {
  readonly href: string;
  readonly children: string;
}

/** The one main action: solid primary, full width, no trailing arrow in the label. */
export function PrimaryButton({ href, children }: Readonly<ButtonProps>): ReactElement {
  return (
    <Section style={{ margin: '24px 0 0' }}>
      <Button
        href={href}
        style={{
          ...styles.buttonBase,
          backgroundColor: emailColors.primary,
          color: emailColors.primaryText,
          padding: '14px 22px',
        }}
      >
        {children}
      </Button>
    </Section>
  );
}

/** Optional second action, directly under the primary. */
export function SecondaryButton({ href, children }: Readonly<ButtonProps>): ReactElement {
  return (
    <Section style={{ margin: '10px 0 0' }}>
      <Button
        href={href}
        style={{
          ...styles.buttonBase,
          backgroundColor: emailColors.panel,
          color: emailColors.text,
          border: `1px solid ${emailColors.border}`,
          padding: '13px 22px',
        }}
      >
        {children}
      </Button>
    </Section>
  );
}

/**
 * A full-width strip inside the panel: it cancels the panel's side padding, the 40px inline value
 * or the 22px phone value, so the strip is as wide as the panel whether or not the client keeps
 * the `<style>` block. It is a `<div>`, not a `Section`: a block's auto width grows into negative
 * margins, while a `Section` table keeps `width="100%"` and only shifts sideways. Gmail drops
 * negative margins; the strip then falls back to the panel's inner width and cannot overflow.
 */
export function PanelBleed({ children }: Readonly<ChildrenProps>): ReactElement {
  return (
    <div className="balo-bleed" style={{ margin: '0 -40px' }}>
      {children}
    </div>
  );
}
