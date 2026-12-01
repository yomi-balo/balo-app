/**
 * DESIGN REFERENCE — email-shell-v2.jsx
 * Ticket TBD · One shared layout ("Record") and block set for every Balo 2.0 notification email
 *
 * WHAT THIS IS
 * - The new look for all emails in apps/api/src/notifications/channels/templates
 *   (76 template files, 113 exported *Email components at d2f616b).
 * - It replaces the pieces in shared.tsx. It is NOT one email: it is the frame, the blocks,
 *   and six example emails that show how the blocks compose.
 * - Uses @react-email/components, already installed. Rendered via the Brevo adapter as today.
 *
 * THE FIVE RULES THAT MAKE THE DESIGN (do not drop any of these)
 * 1. PAGE BACKGROUND IS OFF-WHITE, PANEL IS PURE WHITE. The page is c.page (#F1F5F9) and the
 *    content panel is #FFFFFF with a 1px c.border outline and no shadow. The contrast between
 *    the two is the design: it is what makes the white panel stand out. Set the page colour on
 *    <Body> AND on the full-width wrapper <Section> inside it, because some mail clients drop
 *    styles set on the body. Today's shared.body uses #F8FAFB, which is too close to white to
 *    show the panel at all. Do not reuse it.
 * 2. THE FULL WORDMARK, NOT THE SINGLE LETTER. apps/web/public/brand/balo-wordmark.png
 *    (776x372), shown at 80x38, top left of the panel. Never rebuild the logo from text or a
 *    gradient square (the old LogoRow did). The single-letter icon is not used in emails.
 * 3. NO DARK HERO, NO PILL. The heading sits inside the white panel under the wordmark.
 *    Everything is left-aligned. No gradients anywhere.
 * 4. ONE SOLID BUTTON. c.primary, full width, no trailing arrow in the label
 *    ("View billing", not "View billing →"). An optional outlined secondary sits under it.
 * 5. NO EMOJI IN THE LAYOUT. Not in notice headings, not in buttons. (Emoji inside body copy
 *    is a copy decision and is out of scope here.)
 *
 * COLOURS COME FROM THE APP THEME
 * Every hex below is converted from a token in apps/web/src/app/globals.css (:root, light).
 * Email clients cannot read CSS variables or oklch(), and Outlook ignores rgba(), so the
 * values are hard-coded as solid hex. If the app theme changes, change them here too.
 *
 * OLD → NEW (shared.tsx and friends)
 *   shared.body / container          → EmailShell (page colour + 600px container, 560px panel)
 *   LogoRow                          → wordmark <Img> inside EmailShell. Delete LogoRow.
 *   shared.smallHero, shared.heroBase, SmallHero
 *                                    → removed. Their content moves into the panel:
 *       hero heading                 → <Title>
 *       hero subtext                 → <Lead> (optional; one muted line under the title)
 *   StatusPill + all 31 *PillStyle constants (heroPillStyle, successPill, amberPill, …)
 *                                    → removed. Where a pill said something the heading
 *                                      does not, fold it into the heading or the lead.
 *   shared.card                      → the panel inside EmailShell
 *   shared.greeting / bodyText       → <Greeting> / <Paragraph>
 *   Callout (emoji, bg, borderColor, headingColor)
 *                                    → <Notice tone heading>. No emoji. Tone mapping:
 *       colors.bg, colors.accentLight          → tone="neutral"
 *       colors.primaryLight                    → tone="info"
 *       colors.successLight, green rgba()      → tone="success"
 *       (tone="attention" is new; nothing uses amber in the body today)
 *   projectCardStyle + label/title/meta        → <FactRows>
 *   MeetingWhenBlock                 → <MeetingBlock> (date tile + time + venue)
 *   shared.ctaButton, smallCtaButton, ViewProjectCta → <PrimaryButton>
 *   shared.smallSecondaryButton      → <SecondaryButton>
 *   SupportFooter (Hr + line inside the card)
 *                                    → the supportPrefix prop on EmailShell. The line now
 *                                      sits under the panel, on the page colour.
 *   The wrappers (NoticeShell, ProjectStatusEmail, OpsRequestEmail, ReviewEmailLayout,
 *   CaseBillingReceiptEmail, PartyJoinEmail) keep their props and are re-built on these
 *   blocks, so their callers change little: drop pillLabel, keep the rest.
 *
 * NOT COVERED HERE (need their own look before or during implementation)
 * - ReviewAskBlock and review-email-shared.tsx (own colours, own gradient, star rows).
 * - The value-prop chips in welcome.tsx.
 * - The quoted-message block in conversation-unread-digest.tsx (use Notice tone="neutral"
 *   unless a design says otherwise).
 *
 * THINGS TO CHECK IN REAL INBOXES
 * - Logo URL: the <Img> needs a public absolute URL. `${baseUrl}/brand/balo-wordmark.png`
 *   works only where baseUrl is reachable without login (not localhost, not a protected
 *   preview deployment).
 * - Dark mode: the wordmark is indigo on a transparent background. The head declares
 *   color-scheme: light, but some clients still darken the panel. Test Gmail (iOS/Android)
 *   and Outlook dark mode. If the wordmark gets hard to read, export it on a white
 *   background.
 * - Outlook desktop ignores border-radius, so corners are square there. That is acceptable.
 * - Panel and notice padding sits on <Section> (a table), as shared.card does today.
 *   Classic Outlook ignores padding there; check it and move the padding to an inner
 *   <Column> if the content touches the panel edge.
 * - Phone layout depends on the <style> block in EmailShell. A client that strips it shows
 *   multi-row fact tables in two columns on a phone: cramped but readable. Single facts
 *   and long values use layout="stacked", which needs no <style>.
 * - Fonts: system stack only. Do not @import DM Sans or Geist; Gmail ignores web fonts.
 * - Many *.test.ts files assert rendered strings. Tests that expect pill labels or "→" in
 *   button labels will need updating.
 *
 * COPY
 * Keep every template's existing strings unless told otherwise. The first three examples
 * below use trimmed copy that is waiting on MJ's sign-off; treat it as layout illustration.
 */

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

// ── Tokens (hex converted from apps/web/src/app/globals.css :root) ──────────
export const c = {
  page: '#F1F5F9', // --muted            oklch(0.968 0.007 247.9)   the off-white page
  panel: '#FFFFFF', // --card             the content panel, always pure white
  border: '#E1E7EF', // --border           oklch(0.926 0.013 255)
  text: '#0F1729', // --foreground       oklch(0.206 0.039 265.5)
  textMuted: '#64758B', // --muted-foreground oklch(0.556 0.04 256.8)    on WHITE only (4.71:1)
  // Muted text on the grey page. The token measures 4.30:1 on c.page, under the 4.5:1 AA
  // floor, so footer text uses this darker step of the same hue (5.49:1).
  textOnPage: '#55647A',
  primary: '#0C64F4', // --primary          oklch(0.552 0.228 260.9)   white on it is 5.07:1
  primaryText: '#FFFFFF', // --primary-foreground
};

// Notice tones. bg = token at 10% over white, border = token at 30% over white,
// heading = the app's *-strong token (made for text on its own tint; all above 5:1 here).
export const tones = {
  neutral: { bg: '#F1F5F9', border: '#E1E7EF', heading: '#0F1729' },
  info: { bg: '#E6F3FB', border: '#B2DCF3', heading: '#0063AB' }, // --info / --info-strong
  success: { bg: '#E8F6ED', border: '#B9E3C8', heading: '#00751C' }, // --success / --success-strong
  attention: { bg: '#FEF5E6', border: '#FCE2B5', heading: '#954500' }, // --warning / --warning-strong
};

const font = "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif";

// ── Styles ───────────────────────────────────────────────────────────────────
const s = {
  body: { backgroundColor: c.page, margin: 0, padding: 0, fontFamily: font },
  // Full-width wrapper. Carries the page colour a second time (rule 1).
  page: { backgroundColor: c.page, width: '100%' },
  // 600 wide with 20px gutters = a 560px panel on desktop.
  container: { maxWidth: '600px', margin: '0 auto', padding: '40px 20px 36px' },
  panel: {
    backgroundColor: c.panel,
    border: `1px solid ${c.border}`,
    borderRadius: '14px',
    padding: '36px 40px 40px',
  },
  // colour, font and size style the ALT TEXT. Many clients block images until the reader
  // allows them (classic Outlook does by default); the reader then sees "Balo" in the
  // logo's indigo instead of an empty box.
  wordmark: {
    display: 'block',
    border: 0,
    color: '#220066',
    fontFamily: font,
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
    color: c.text,
  },
  lead: { margin: '6px 0 0', fontSize: '15px', lineHeight: '24px', color: c.textMuted },
  greeting: {
    margin: '20px 0 0',
    fontSize: '15px',
    lineHeight: '24px',
    fontWeight: 500,
    color: c.text,
  },
  paragraph: { margin: '10px 0 0', fontSize: '15px', lineHeight: '24px', color: c.text },
  facts: {
    margin: '24px 0 0',
    border: `1px solid ${c.border}`,
    borderRadius: '10px',
    borderCollapse: 'separate',
  },
  factLabel: {
    width: '104px',
    padding: '14px 0 14px 16px',
    fontSize: '14px',
    lineHeight: '22px',
    color: c.textMuted,
    verticalAlign: 'top',
  },
  factValue: {
    padding: '14px 16px',
    fontSize: '14px',
    lineHeight: '22px',
    fontWeight: 500,
    color: c.text,
    verticalAlign: 'top',
  },
  factStack: { padding: '12px 16px' },
  factStackLabel: { margin: 0, fontSize: '13px', lineHeight: '20px', color: c.textMuted },
  factStackValue: {
    margin: '2px 0 0',
    fontSize: '14px',
    lineHeight: '22px',
    fontWeight: 500,
    color: c.text,
  },
  tile: {
    width: '76px',
    border: `1px solid ${c.border}`,
    borderRadius: '10px',
    borderCollapse: 'separate',
    textAlign: 'center',
  },
  tileMonth: {
    backgroundColor: c.primary,
    color: c.primaryText,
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
    color: c.text,
  },
  tileWeekday: { padding: '0 0 8px', fontSize: '12px', lineHeight: '16px', color: c.textMuted },
  meetingLine: { margin: 0, fontSize: '15px', lineHeight: '22px', color: c.text },
  notice: { margin: '16px 0 0', borderRadius: '10px', padding: '14px 16px' },
  noticeHeading: { margin: '0 0 2px', fontSize: '14px', lineHeight: '22px', fontWeight: 600 },
  noticeText: { margin: 0, fontSize: '14px', lineHeight: '22px', color: c.text },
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
  smallNote: { margin: '20px 0 0', fontSize: '13px', lineHeight: '20px', color: c.textMuted },
  footer: { padding: '24px 40px 0' },
  footerText: { margin: '0 0 6px', fontSize: '13px', lineHeight: '20px', color: c.textOnPage },
  footerLink: { color: c.primary, textDecoration: 'underline' },
  footerLegalLink: { color: c.textOnPage, textDecoration: 'underline' },
};

// ── Frame ────────────────────────────────────────────────────────────────────

/**
 * Wraps every email: page colour → 600px container → white panel (wordmark + children)
 * → footer on the page colour. `supportPrefix` replaces the old <SupportFooter prefix>.
 */
export function EmailShell({ previewText, baseUrl, supportPrefix = 'Questions?', children }) {
  return (
    <Html lang="en" dir="ltr">
      <Head>
        <meta name="color-scheme" content="light" />
        <meta name="supported-color-schemes" content="light" />
        {/* Phones: tighter gutters, and fact rows stack (label above value) because a narrow
            right-hand column wraps long values badly. Clients that ignore <style> keep the
            desktop spacing and the two columns. */}
        <style>{`
          @media only screen and (max-width: 480px) {
            .balo-container { padding: 20px 12px 28px !important; }
            .balo-panel { padding: 28px 22px 30px !important; }
            .balo-footer { padding: 20px 22px 0 !important; }
            .balo-fact-label { display: block !important; width: 100% !important; box-sizing: border-box !important; padding: 12px 16px 0 !important; font-size: 13px !important; line-height: 20px !important; }
            .balo-fact-value { display: block !important; width: 100% !important; box-sizing: border-box !important; padding: 2px 16px 12px !important; border-top: 0 !important; }
          }
        `}</style>
      </Head>
      <Preview>{previewText}</Preview>
      <Body style={s.body}>
        <Section style={s.page}>
          <Container className="balo-container" style={s.container}>
            <Section className="balo-panel" style={s.panel}>
              <Img
                src={`${baseUrl}/brand/balo-wordmark.png`}
                width="80"
                height="38"
                alt="Balo"
                style={s.wordmark}
              />
              {children}
            </Section>

            <Section className="balo-footer" style={s.footer}>
              <Text style={s.footerText}>
                {supportPrefix} Reply to this email or write to{' '}
                <Link href="mailto:support@getbalo.com" style={s.footerLink}>
                  support@getbalo.com
                </Link>
                .
              </Text>
              <Text style={s.footerText}>
                © {new Date().getFullYear()} Balo Technologies Pty Ltd, Melbourne, Australia
              </Text>
              <Text style={{ ...s.footerText, margin: 0 }}>
                <Link href={`${baseUrl}/legal/privacy`} style={s.footerLegalLink}>
                  Privacy Policy
                </Link>
                {'\u00A0\u00A0\u00A0'}
                <Link href={`${baseUrl}/legal/terms`} style={s.footerLegalLink}>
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

// ── Blocks ───────────────────────────────────────────────────────────────────

/** The email's one heading. Replaces the hero heading. Plain statement of what happened. */
export function Title({ children }) {
  return (
    <Heading as="h1" style={s.title}>
      {children}
    </Heading>
  );
}

/** Optional muted line under the title. Replaces the hero subtext. One sentence. */
export function Lead({ children }) {
  return <Text style={s.lead}>{children}</Text>;
}

export function Greeting({ firstName }) {
  return <Text style={s.greeting}>Hi {firstName},</Text>;
}

export function Paragraph({ children }) {
  return <Text style={s.paragraph}>{children}</Text>;
}

/**
 * Labelled facts in a bordered box. Replaces the project card and any "label: value"
 * sentence worth scanning. rows = [{ label, value }]. Never put a fee or margin here
 * (fee concealment applies as everywhere).
 *
 * layout="columns" (default): label left, value right. Use it for two or more facts.
 *   On phones the two cells stack, label above value, through the media query in
 *   EmailShell: a label column leaves too little room for the value on a narrow screen.
 * layout="stacked": label above value at every width. Use it when there is ONE fact, or
 *   when the value is long free text such as a project title. A lone project title in a
 *   right-hand column wraps to four lines on a phone; stacked, it takes two.
 */
export function FactRows({ rows, layout = 'columns' }) {
  return (
    <Section style={s.facts}>
      {rows.map((row, i) => {
        const divider = i === 0 ? {} : { borderTop: `1px solid ${c.border}` };
        if (layout === 'stacked') {
          return (
            <Row key={row.label}>
              <Column style={{ ...s.factStack, ...divider }}>
                <Text style={s.factStackLabel}>{row.label}</Text>
                <Text style={s.factStackValue}>{row.value}</Text>
              </Column>
            </Row>
          );
        }
        return (
          <Row key={row.label}>
            <Column className="balo-fact-label" style={{ ...s.factLabel, ...divider }}>
              {row.label}
            </Column>
            <Column className="balo-fact-value" style={{ ...s.factValue, ...divider }}>
              {row.value}
            </Column>
          </Row>
        );
      })}
    </Section>
  );
}

/**
 * Date tile + time + venue for any meeting email. Replaces MeetingWhenBlock.
 * All five strings must be formatted in ONE explicit time zone, the same one the template
 * already uses for its window string (never the worker's own TZ). `zone` names it for the
 * reader, e.g. "Melbourne time" or "UTC".
 */
export function MeetingBlock({
  monthYear,
  day,
  weekday,
  time,
  zone,
  venue = 'Video call in Balo',
}) {
  return (
    <Section style={{ margin: '20px 0 0' }}>
      <Row>
        <Column style={{ width: '94px', verticalAlign: 'middle' }}>
          <table role="presentation" width="76" cellPadding={0} cellSpacing={0} style={s.tile}>
            <tbody>
              <tr>
                <td style={s.tileMonth}>{monthYear}</td>
              </tr>
              <tr>
                <td style={s.tileDay}>{day}</td>
              </tr>
              <tr>
                <td style={s.tileWeekday}>{weekday}</td>
              </tr>
            </tbody>
          </table>
        </Column>
        <Column style={{ verticalAlign: 'middle' }}>
          <Text style={{ ...s.meetingLine, fontWeight: 600 }}>{time}</Text>
          <Text style={s.meetingLine}>{zone}</Text>
          <Text style={{ ...s.meetingLine, color: c.textMuted }}>{venue}</Text>
        </Column>
      </Row>
    </Section>
  );
}

/**
 * A tinted box for one thing the reader should not miss. Replaces Callout.
 * tone: 'neutral' (default: "what happens next", reasons, quoted text), 'info',
 * 'success', 'attention'. `heading` is optional. No emoji.
 */
export function Notice({ tone = 'neutral', heading, children }) {
  const t = tones[tone];
  return (
    <Section style={{ ...s.notice, backgroundColor: t.bg, border: `1px solid ${t.border}` }}>
      {heading ? <Text style={{ ...s.noticeHeading, color: t.heading }}>{heading}</Text> : null}
      <Text style={s.noticeText}>{children}</Text>
    </Section>
  );
}

/** The one main action. Solid primary, full width. Label has no trailing arrow. */
export function PrimaryButton({ href, children }) {
  return (
    <Section style={{ margin: '24px 0 0' }}>
      <Button
        href={href}
        style={{
          ...s.buttonBase,
          backgroundColor: c.primary,
          color: c.primaryText,
          padding: '14px 22px',
        }}
      >
        {children}
      </Button>
    </Section>
  );
}

/** Optional second action, directly under the primary. */
export function SecondaryButton({ href, children }) {
  return (
    <Section style={{ margin: '10px 0 0' }}>
      <Button
        href={href}
        style={{
          ...s.buttonBase,
          backgroundColor: c.panel,
          color: c.text,
          border: `1px solid ${c.border}`,
          padding: '13px 22px',
        }}
      >
        {children}
      </Button>
    </Section>
  );
}

/** Small muted text under the buttons, for "if this then that" housekeeping. */
export function SmallNote({ children }) {
  return <Text style={s.smallNote}>{children}</Text>;
}

// ── Examples: how the blocks compose ─────────────────────────────────────────
// Block order is always: Title → Lead? → Notice(attention)? → Greeting → Paragraphs →
// FactRows / MeetingBlock? → Notice? → PrimaryButton → SecondaryButton? → SmallNote?

/** meeting-absence-emails.tsx (client side). Title + paragraph + facts + button. */
export function SessionDidNotConnectExample({ baseUrl }) {
  return (
    <EmailShell previewText="Your session didn't connect" baseUrl={baseUrl}>
      <Title>Your session didn't connect</Title>
      <Greeting firstName="Yomi" />
      <Paragraph>We're sorry. Charles Akintunde wasn't able to join.</Paragraph>
      <FactRows
        rows={[
          { label: 'Session', value: 'Consultation with Charles Akintunde' },
          { label: 'Scheduled', value: '19 November 2026' },
          { label: 'Charged', value: 'Nothing. The funds we set aside are back in your balance.' },
        ]}
      />
      <PrimaryButton href={`${baseUrl}/billing`}>View billing</PrimaryButton>
    </EmailShell>
  );
}

/** meeting-calendar-invite.tsx. Title + meeting block + two buttons + small note. */
export function CalendarInviteExample({ baseUrl }) {
  return (
    <EmailShell previewText="Consultation with Charles Akintunde" baseUrl={baseUrl}>
      <Title>Consultation with Charles Akintunde</Title>
      <MeetingBlock
        monthYear="Nov 2026"
        day="19"
        weekday="Thursday"
        time="2:15 to 3:15 pm"
        zone="Melbourne time"
      />
      <Greeting firstName="Yomi" />
      <Paragraph>
        The calendar file for this call is attached, so it lands in your own calendar. It isn't a
        duplicate of anything else Balo has sent you.
      </Paragraph>
      <PrimaryButton href={`${baseUrl}/cases`}>Open in Balo</PrimaryButton>
      <SecondaryButton href={`${baseUrl}/add-to-calendar`}>Add to calendar</SecondaryButton>
      <SmallNote>
        Not in your calendar? Accept the invite in your email app so the entry follows any changes,
        or add it yourself. To reschedule or cancel, use Balo. Replying to this invite doesn't
        change anything.
      </SmallNote>
    </EmailShell>
  );
}

/** change-order-emails.tsx. Title + paragraph + facts + button. */
export function ChangeApprovedExample({ baseUrl }) {
  return (
    <EmailShell previewText="Change approved" baseUrl={baseUrl}>
      <Title>Change approved</Title>
      <Greeting firstName="Yomi" />
      <Paragraph>
        A change to this project has been approved. Figures are on the project page.
      </Paragraph>
      <FactRows
        rows={[
          {
            label: 'Project',
            value: 'IRM Phase 1: Commerce Cloud booking journey on Experience Cloud portal',
          },
          { label: 'Change from', value: 'Charles Akintunde' },
          { label: 'Approved by', value: 'Michael @ Getbalo' },
        ]}
      />
      <PrimaryButton href={`${baseUrl}/projects`}>Open the project</PrimaryButton>
    </EmailShell>
  );
}

/**
 * project-exploratory-requested.tsx, i.e. the ProjectStatusEmail wrapper (about 23 callers).
 * Live copy, unchanged. Shows Lead, a single fact with layout="stacked", and Notice
 * tone="neutral".
 */
export function ScopingCallExample({ baseUrl }) {
  return (
    <EmailShell
      previewText="Yomi, let's scope your project on a quick call"
      baseUrl={baseUrl}
      supportPrefix="Questions about your project?"
    >
      <Title>Balo wants a quick scoping call.</Title>
      <Lead>A 20-minute call helps us match you precisely.</Lead>
      <Greeting firstName="Yomi" />
      <Paragraph>
        Before we invite experts, we'd like a short exploratory call to sharpen the scope of your
        project. It takes about 20 minutes and means the specialists we line up are the right fit
        from day one.
      </Paragraph>
      <FactRows
        layout="stacked"
        rows={[
          {
            label: 'Your project',
            value: 'IRM Phase 1: Commerce Cloud booking journey on Experience Cloud portal',
          },
        ]}
      />
      <Notice heading="What happens next">
        Open your request and pick a time that suits you. After the call, we'll invite the experts
        best suited to your scope.
      </Notice>
      <PrimaryButton href={`${baseUrl}/projects`}>Book your call</PrimaryButton>
    </EmailShell>
  );
}

/**
 * calendar-reconnect-required.tsx (still searchable). Live copy, unchanged.
 * Shows Notice tone="attention" without a heading, placed straight under the title:
 * the old hero subtext becomes the notice when the reader has to act.
 */
export function CalendarDisconnectedExample({ baseUrl }) {
  return (
    <EmailShell
      previewText="Your calendar disconnected"
      baseUrl={baseUrl}
      supportPrefix="Need a hand reconnecting?"
    >
      <Title>Your calendar disconnected</Title>
      <Notice tone="attention">
        You're still appearing in Balo search, but bookings are paused until you reconnect.
      </Notice>
      <Greeting firstName="Yomi" />
      <Paragraph>
        Balo lost access to your Google Calendar. We can't check it for busy time, so we've paused
        bookings with you until it's reconnected — that way nothing gets booked over time you've
        already committed. Your Balo search listing, profile, rate and past bookings are untouched.
        Reconnecting opens your availability straight back up.
      </Paragraph>
      <Paragraph>
        If you turned Balo's access off at your calendar provider, you may need to remove it there
        first before reconnecting — the consent screen won't ask again otherwise.
      </Paragraph>
      <PrimaryButton href={`${baseUrl}/expert/calendar`}>Reconnect calendar</PrimaryButton>
    </EmailShell>
  );
}

/**
 * credit-topup-completed.tsx. Live copy, unchanged; the bracketed words are template values.
 * Shows Lead and Notice tone="success" with a heading (the old green Callout).
 */
export function TopUpCompletedExample({ baseUrl }) {
  return (
    <EmailShell
      previewText="You're topped up"
      baseUrl={baseUrl}
      supportPrefix="Questions about your balance?"
    >
      <Title>You're topped up</Title>
      <Lead>[balance] is ready whenever you are.</Lead>
      <Greeting firstName="Yomi" />
      <Paragraph>
        Your top-up went through. [amount] of credit has been added to your balance.
      </Paragraph>
      <Notice tone="success" heading="Bonus credit applied">
        [bonus] of promo credit was added on top of your top-up.
      </Notice>
      <Paragraph>
        Your balance is now [balance]. It stays active until [date] — any consultation or top-up
        keeps it going, so nothing is left hanging.
      </Paragraph>
      <PrimaryButton href={`${baseUrl}/experts`}>Find an expert</PrimaryButton>
    </EmailShell>
  );
}

export const examples = {
  'session-did-not-connect': SessionDidNotConnectExample,
  'calendar-invite': CalendarInviteExample,
  'change-approved': ChangeApprovedExample,
  'scoping-call': ScopingCallExample,
  'calendar-disconnected': CalendarDisconnectedExample,
  'top-up-completed': TopUpCompletedExample,
};
