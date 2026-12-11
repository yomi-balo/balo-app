import { useEffect, useRef, useState } from 'react';

// ══════════════════════════════════════════════════════════════════
// BAL-699 — Agency members who don't consult
//
// Not everyone at an agency consults. An agency's owner is often its
// director: they run the team and Balo pays the agency, but they never
// take a call. ADR-1034 (edited 2026-12-11): agency membership belongs to
// the person, not the expert profile.
//
// This file shows:
//   1. Signup — the consulting question after "Become an Expert", and the
//      agency set-up step for someone who answers No (new agency, joining an
//      existing one, and the three refusals).
//   2. The agency side for a member with no expert profile — sidebar,
//      dashboard by stage, and Agency settings (Team, Payouts).
//   3. The Payouts note shown before the agency has an approved expert.
//
// Persona: Elena Morris, owner of Cloudline Partners, with no expert
// profile — the same person BAL-631's agency-engagements.jsx uses for its
// "admin who doesn't deliver" scenario.
//
// Visual rules: Geist, flat cards (no shadow), solid blue primary, no
// gradients. Agency = emerald + Building2, matching BAL-631's Agency lens.
//
// Scenarios: the control bar at the top. Build notes at the bottom are the
// spec beside the picture.
// ══════════════════════════════════════════════════════════════════

const c = {
  bg: '#F8FAFB',
  surface: '#FFFFFF',
  surfaceSubtle: '#F1F4F8',
  border: '#E0E4EB',
  borderSubtle: '#EAEFF5',
  text: '#111827',
  textSecondary: '#4B5563',
  textTertiary: '#6B7280',
  primary: '#2563EB',
  primaryHover: '#1D4ED8',
  primaryLight: '#EFF6FF',
  primaryBorder: '#BFDBFE',
  agency: '#059669',
  agencyText: '#047857',
  agencyLight: '#ECFDF5',
  agencyBorder: '#A7F3D0',
  warning: '#D97706',
  warningText: '#B45309',
  warningLight: '#FFFBEB',
  warningBorder: '#FDE68A',
  error: '#DC2626',
  errorLight: '#FEF2F2',
  errorBorder: '#FECACA',
  payouts: '#4F6EF7',
  font: "'Geist', ui-sans-serif, system-ui, -apple-system, sans-serif",
};

// ── Mock data ───────────────────────────────────────────────────

const AGENCY = { name: 'Cloudline Partners', domain: 'cloudlinepartners.com' };
const OWNER = { first: 'Elena', name: 'Elena Morris', initials: 'EM' };
const MEMBER = { first: 'Marcus', name: 'Marcus Webb', initials: 'MW' };

const PEOPLE = {
  elena: {
    name: 'Elena Morris',
    email: 'elena@cloudlinepartners.com',
    role: 'Owner',
    status: 'none',
  },
  dana: {
    name: 'Dana Lee',
    email: 'dana@cloudlinepartners.com',
    role: 'Admin',
    status: 'rated',
    rating: '4.9',
    reviews: 12,
  },
  sam: { name: 'Sam Ortiz', email: 'sam@cloudlinepartners.com', role: 'Expert', status: 'new' },
  priya: {
    name: 'Priya Nair',
    email: 'priya@cloudlinepartners.com',
    role: 'Expert',
    status: 'review',
  },
  tom: { name: 'Tom Becker', email: 'tom@cloudlinepartners.com', role: 'Expert', status: 'review' },
  marcus: {
    name: 'Marcus Webb',
    email: 'marcus@cloudlinepartners.com',
    role: 'Expert',
    status: 'none',
  },
};

/** The agency at each stage of a non-consulting owner's first weeks. */
const STAGES = {
  fresh: { team: ['elena'], invited: 0, approved: 0, inReview: 0, details: false, live: 0 },
  review: {
    team: ['elena', 'priya', 'tom'],
    invited: 3,
    approved: 0,
    inReview: 2,
    details: false,
    live: 0,
  },
  needsDetails: {
    team: ['elena', 'sam', 'priya', 'tom'],
    invited: 3,
    approved: 1,
    inReview: 2,
    details: false,
    live: 0,
  },
  ready: {
    team: ['elena', 'dana', 'sam', 'priya', 'tom'],
    invited: 4,
    approved: 2,
    inReview: 2,
    details: true,
    live: 2,
  },
};

// ── Icons (lucide paths) ────────────────────────────────────────

function Svg({ size = 16, color = 'currentColor', children, style }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke={color}
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      style={{ flexShrink: 0, ...style }}
      aria-hidden="true"
    >
      {children}
    </svg>
  );
}

const Icons = {
  home: (p) => (
    <Svg {...p}>
      <path d="M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
      <path d="M9 22V12h6v10" />
    </Svg>
  ),
  briefcase: (p) => (
    <Svg {...p}>
      <rect x="2" y="7" width="20" height="14" rx="2" />
      <path d="M16 21V5a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v16" />
    </Svg>
  ),
  users: (p) => (
    <Svg {...p}>
      <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
      <circle cx="9" cy="7" r="4" />
      <path d="M22 21v-2a4 4 0 0 0-3-3.87" />
      <path d="M16 3.13a4 4 0 0 1 0 7.75" />
    </Svg>
  ),
  userPlus: (p) => (
    <Svg {...p}>
      <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
      <circle cx="9" cy="7" r="4" />
      <path d="M19 8v6M22 11h-6" />
    </Svg>
  ),
  card: (p) => (
    <Svg {...p}>
      <rect x="1" y="4" width="22" height="16" rx="2" />
      <path d="M1 10h22" />
    </Svg>
  ),
  sliders: (p) => (
    <Svg {...p}>
      <path d="M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3M1 14h6M9 8h6M17 16h6" />
    </Svg>
  ),
  user: (p) => (
    <Svg {...p}>
      <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" />
      <circle cx="12" cy="7" r="4" />
    </Svg>
  ),
  building: (p) => (
    <Svg {...p}>
      <path d="M6 22V4a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v18Z" />
      <path d="M6 12H4a2 2 0 0 0-2 2v6a2 2 0 0 0 2 2h2" />
      <path d="M18 9h2a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-2" />
      <path d="M10 6h4M10 10h4M10 14h4M10 18h4" />
    </Svg>
  ),
  check: (p) => (
    <Svg {...p}>
      <path d="M20 6 9 17l-5-5" />
    </Svg>
  ),
  clock: (p) => (
    <Svg {...p}>
      <circle cx="12" cy="12" r="10" />
      <path d="M12 6v6l4 2" />
    </Svg>
  ),
  lock: (p) => (
    <Svg {...p}>
      <rect x="3" y="11" width="18" height="11" rx="2" />
      <path d="M7 11V7a5 5 0 0 1 10 0v4" />
    </Svg>
  ),
  mail: (p) => (
    <Svg {...p}>
      <rect x="2" y="4" width="20" height="16" rx="2" />
      <path d="m22 7-10 5L2 7" />
    </Svg>
  ),
  arrowRight: (p) => (
    <Svg {...p}>
      <path d="M5 12h14M12 5l7 7-7 7" />
    </Svg>
  ),
  arrowLeft: (p) => (
    <Svg {...p}>
      <path d="M19 12H5M12 19l-7-7 7-7" />
    </Svg>
  ),
  chevronRight: (p) => (
    <Svg {...p}>
      <path d="m9 18 6-6-6-6" />
    </Svg>
  ),
  alert: (p) => (
    <Svg {...p}>
      <circle cx="12" cy="12" r="10" />
      <path d="M12 8v4M12 16h.01" />
    </Svg>
  ),
  info: (p) => (
    <Svg {...p}>
      <circle cx="12" cy="12" r="10" />
      <path d="M12 16v-4M12 8h.01" />
    </Svg>
  ),
  star: (p) => (
    <Svg {...p}>
      <path d="m12 2 3.09 6.26L22 9.27l-5 4.87 1.18 6.88L12 17.77l-6.18 3.25L7 14.14 2 9.27l6.91-1.01L12 2z" />
    </Svg>
  ),
  bell: (p) => (
    <Svg {...p}>
      <path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9" />
      <path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" />
    </Svg>
  ),
  spinner: ({ size = 16 }) => (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      style={{ animation: 'balo-spin 0.8s linear infinite' }}
      aria-hidden="true"
    >
      <circle cx="12" cy="12" r="9" stroke="currentColor" strokeOpacity="0.25" strokeWidth="3" />
      <path d="M21 12a9 9 0 0 0-9-9" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
    </svg>
  ),
};

// ── Primitives ──────────────────────────────────────────────────

function Button({ children, onClick, variant = 'primary', disabled, full, size = 'md' }) {
  const [hover, setHover] = useState(false);
  const base = {
    height: size === 'sm' ? 34 : 44,
    padding: size === 'sm' ? '0 14px' : '0 18px',
    borderRadius: 10,
    fontSize: size === 'sm' ? 13 : 14,
    fontWeight: 600,
    fontFamily: c.font,
    cursor: disabled ? 'not-allowed' : 'pointer',
    opacity: disabled ? 0.6 : 1,
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    width: full ? '100%' : undefined,
    transition: 'background .15s, border-color .15s',
    whiteSpace: 'nowrap',
  };
  const variants = {
    primary: {
      border: 'none',
      color: '#fff',
      background: hover && !disabled ? c.primaryHover : c.primary,
    },
    secondary: {
      border: `1px solid ${hover && !disabled ? '#CBD2DC' : c.border}`,
      color: c.text,
      background: c.surface,
    },
    ghost: {
      border: 'none',
      color: hover ? c.text : c.textSecondary,
      background: hover ? c.surfaceSubtle : 'transparent',
    },
  };
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
      style={{ ...base, ...variants[variant] }}
    >
      {children}
    </button>
  );
}

function Card({ children, style }) {
  return (
    <div
      style={{
        background: c.surface,
        border: `1px solid ${c.border}`,
        borderRadius: 14,
        ...style,
      }}
    >
      {children}
    </div>
  );
}

function Pill({ children, tone = 'neutral' }) {
  const tones = {
    neutral: { bg: c.surfaceSubtle, fg: c.textSecondary, bd: c.borderSubtle },
    agency: { bg: c.agencyLight, fg: c.agencyText, bd: c.agencyBorder },
    primary: { bg: c.primaryLight, fg: c.primaryHover, bd: c.primaryBorder },
    warning: { bg: c.warningLight, fg: c.warningText, bd: c.warningBorder },
  };
  const t = tones[tone];
  return (
    <span
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: 4,
        padding: '2px 8px',
        borderRadius: 999,
        fontSize: 11.5,
        fontWeight: 600,
        background: t.bg,
        color: t.fg,
        border: `1px solid ${t.bd}`,
        whiteSpace: 'nowrap',
      }}
    >
      {children}
    </span>
  );
}

function Note({ children, tone = 'info', icon }) {
  const tones = {
    info: { bg: c.surfaceSubtle, bd: c.borderSubtle, fg: c.text, ic: c.textTertiary },
    agency: { bg: c.agencyLight, bd: c.agencyBorder, fg: c.text, ic: c.agency },
    error: { bg: c.errorLight, bd: c.errorBorder, fg: c.error, ic: c.error },
  };
  const t = tones[tone];
  const I = icon ?? (tone === 'error' ? Icons.alert : Icons.info);
  return (
    <div
      role={tone === 'error' ? 'alert' : undefined}
      style={{
        display: 'flex',
        gap: 10,
        padding: '12px 14px',
        borderRadius: 10,
        background: t.bg,
        border: `1px solid ${t.bd}`,
        color: t.fg,
        fontSize: 13.5,
        lineHeight: 1.55,
        textAlign: 'left',
      }}
    >
      <I size={16} color={t.ic} style={{ marginTop: 2 }} />
      <div>{children}</div>
    </div>
  );
}

function Avatar({ initials, size = 32, tone = 'neutral' }) {
  return (
    <div
      aria-hidden="true"
      style={{
        width: size,
        height: size,
        borderRadius: size / 4,
        background: tone === 'agency' ? c.agencyLight : c.surfaceSubtle,
        color: tone === 'agency' ? c.agencyText : c.textSecondary,
        border: `1px solid ${tone === 'agency' ? c.agencyBorder : c.borderSubtle}`,
        display: 'grid',
        placeItems: 'center',
        fontSize: size * 0.36,
        fontWeight: 650,
        flexShrink: 0,
      }}
    >
      {initials}
    </div>
  );
}

/** "Cloudline Partners'" and "Acme's". BAL-699 ships this as one shared helper. */
function possessive(name) {
  return name.endsWith('s') ? `${name}'` : `${name}'s`;
}

function initialsOf(name) {
  return name
    .split(' ')
    .map((part) => part.charAt(0))
    .join('')
    .slice(0, 2);
}

const h1 = {
  fontSize: 28,
  lineHeight: 1.2,
  fontWeight: 600,
  letterSpacing: '-0.02em',
  color: c.text,
  margin: 0,
  outline: 'none',
};
const lead = {
  fontSize: 15,
  lineHeight: 1.6,
  color: c.textSecondary,
  margin: '12px 0 0',
};

// ══════════════════════════════════════════════════════════════════
// SIGNUP
// ══════════════════════════════════════════════════════════════════

function ProgressDots({ current, total }) {
  return (
    <div style={{ display: 'flex', gap: 6 }} aria-label={`Step ${current} of ${total}`}>
      {Array.from({ length: total }).map((_, i) => (
        <div
          key={i}
          style={{
            width: i + 1 === current ? 20 : 6,
            height: 6,
            borderRadius: 99,
            background: i + 1 <= current ? c.primary : c.border,
            transition: 'all .3s',
          }}
        />
      ))}
    </div>
  );
}

/** The onboarding frame: logo, progress, a centred column. Mirrors onboarding-frame.tsx. */
function OnboardingFrame({ step, children }) {
  return (
    <div
      style={{
        background: c.bg,
        minHeight: 640,
        borderRadius: 16,
        border: `1px solid ${c.border}`,
        overflow: 'hidden',
      }}
    >
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          padding: '18px 24px',
        }}
      >
        <span style={{ fontSize: 17, fontWeight: 700, color: c.text, letterSpacing: '-0.02em' }}>
          Balo
        </span>
        <ProgressDots current={step} total={5} />
        <span style={{ fontSize: 13, color: c.textTertiary }}>Sign out</span>
      </div>
      <div style={{ display: 'flex', justifyContent: 'center', padding: '40px 20px 56px' }}>
        <div style={{ width: '100%', maxWidth: 560 }}>{children}</div>
      </div>
    </div>
  );
}

function BackLink({ onClick }) {
  return (
    <div style={{ marginTop: 24, display: 'flex', justifyContent: 'center' }}>
      <Button variant="ghost" onClick={onClick}>
        <Icons.arrowLeft size={15} /> Back
      </Button>
    </div>
  );
}

function useHeadingFocus(dep) {
  const ref = useRef(null);
  useEffect(() => {
    const t = setTimeout(() => ref.current?.focus(), 80);
    return () => clearTimeout(t);
  }, [dep]);
  return ref;
}

/* ── 1. The consulting question ───────────────────────────────── */

function ChoiceRow({ title, body, cta, onClick, icon: I, tone }) {
  const [hover, setHover] = useState(false);
  const accent = tone === 'agency' ? c.agency : c.primary;
  return (
    <button
      type="button"
      onClick={onClick}
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: 16,
        width: '100%',
        padding: '18px 18px',
        borderRadius: 14,
        border: `1px solid ${hover ? accent : c.border}`,
        background: c.surface,
        cursor: 'pointer',
        textAlign: 'left',
        fontFamily: c.font,
        transition: 'border-color .15s',
      }}
    >
      <div
        style={{
          width: 44,
          height: 44,
          borderRadius: 12,
          display: 'grid',
          placeItems: 'center',
          background: tone === 'agency' ? c.agencyLight : c.primaryLight,
          flexShrink: 0,
        }}
      >
        <I size={20} color={accent} />
      </div>
      <div style={{ flex: 1, minWidth: 0 }}>
        <p style={{ margin: 0, fontSize: 16, fontWeight: 600, color: c.text }}>{title}</p>
        <p style={{ margin: '4px 0 0', fontSize: 14, lineHeight: 1.5, color: c.textSecondary }}>
          {body}
        </p>
      </div>
      <span
        style={{
          display: 'inline-flex',
          alignItems: 'center',
          gap: 6,
          fontSize: 13.5,
          fontWeight: 600,
          color: accent,
          whiteSpace: 'nowrap',
        }}
      >
        {cta} <Icons.arrowRight size={15} color={accent} />
      </span>
    </button>
  );
}

function ConsultingQuestion({ onPick }) {
  const ref = useHeadingFocus('q');
  return (
    <OnboardingFrame step={4}>
      <h1 ref={ref} tabIndex={-1} style={{ ...h1, textAlign: 'center' }}>
        Will you take on client work yourself?
      </h1>
      <p style={{ ...lead, textAlign: 'center' }}>
        Some agency owners and admins run the team on Balo without consulting. You can change your
        mind later.
      </p>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 12, marginTop: 32 }}>
        <ChoiceRow
          icon={Icons.user}
          title="Yes, I'll consult"
          body="Apply as an expert. Balo reviews every application, then clients can find and book you."
          cta="Apply"
          onClick={() => onPick('consult')}
        />
        <ChoiceRow
          icon={Icons.building}
          tone="agency"
          title="No, I'll manage my team"
          body="Set up your agency, bring your consultants in, and add the details Balo pays you into. No expert profile needed."
          cta="Set up"
          onClick={() => onPick('manage')}
        />
      </div>
      <BackLink onClick={() => onPick('back')} />
    </OnboardingFrame>
  );
}

/* ── 2. Agency set-up (the "No" branch) ───────────────────────── */

function SummaryRow({ label, value, first }) {
  return (
    <div
      style={{
        display: 'flex',
        justifyContent: 'space-between',
        gap: 16,
        padding: '11px 0',
        borderTop: first ? 'none' : `1px solid ${c.borderSubtle}`,
        fontSize: 14,
      }}
    >
      <span style={{ color: c.textTertiary }}>{label}</span>
      <span style={{ color: c.text, fontWeight: 500, textAlign: 'right' }}>{value}</span>
    </div>
  );
}

function NextSteps({ items }) {
  return (
    <ol style={{ listStyle: 'none', margin: 0, padding: 0 }}>
      {items.map((item, i) => (
        <li key={item} style={{ display: 'flex', gap: 12, padding: '8px 0', fontSize: 14 }}>
          <span
            style={{
              width: 22,
              height: 22,
              borderRadius: 99,
              border: `1px solid ${c.border}`,
              display: 'grid',
              placeItems: 'center',
              fontSize: 12,
              fontWeight: 600,
              color: c.textSecondary,
              flexShrink: 0,
            }}
          >
            {i + 1}
          </span>
          <span style={{ color: c.textSecondary, lineHeight: 1.55 }}>{item}</span>
        </li>
      ))}
    </ol>
  );
}

function SetupProvision({ error, onDone, onBack }) {
  const ref = useHeadingFocus('provision');
  const [busy, setBusy] = useState(false);
  return (
    <OnboardingFrame step={5}>
      <div style={{ textAlign: 'center' }}>
        <div
          style={{
            width: 52,
            height: 52,
            borderRadius: 14,
            margin: '0 auto 20px',
            display: 'grid',
            placeItems: 'center',
            background: c.agencyLight,
            border: `1px solid ${c.agencyBorder}`,
          }}
        >
          <Icons.building size={24} color={c.agency} />
        </div>
        <h1 ref={ref} tabIndex={-1} style={h1}>
          Set up {AGENCY.name} on Balo
        </h1>
        <p style={lead}>
          You&apos;re the first person from {AGENCY.domain} here, so you&apos;ll own {AGENCY.name}{' '}
          on Balo. Consultants who sign up with an @{AGENCY.domain} email join it automatically.
        </p>
      </div>
      <Card style={{ padding: '6px 20px 4px', marginTop: 28 }}>
        <div>
          <SummaryRow first label="Agency" value={AGENCY.name} />
          <SummaryRow label="Email domain" value={AGENCY.domain} />
          <SummaryRow label="Your role" value="Owner" />
          <SummaryRow label="Expert profile" value="None — you won't consult" />
        </div>
      </Card>
      <div style={{ marginTop: 24 }}>
        <p style={{ margin: '0 0 6px', fontSize: 13, fontWeight: 600, color: c.text }}>
          What happens next
        </p>
        <NextSteps
          items={[
            'Invite your consultants. Each one applies as an expert, and Balo reviews them.',
            `Once one is approved, add the bank details Balo pays ${AGENCY.name} into.`,
            'Follow their projects from the Agency view.',
          ]}
        />
      </div>
      {error && (
        <div style={{ marginTop: 16 }}>
          <Note tone="error">
            We couldn&apos;t set up {AGENCY.name} just now. Nothing was changed. Please try again.
          </Note>
        </div>
      )}
      <div style={{ marginTop: 24 }}>
        <Button
          full
          disabled={busy}
          onClick={() => {
            setBusy(true);
            setTimeout(() => {
              setBusy(false);
              onDone();
            }, 700);
          }}
        >
          {busy ? (
            <>
              <Icons.spinner /> Setting up&hellip;
            </>
          ) : (
            `Set up ${AGENCY.name}`
          )}
        </Button>
      </div>
      <BackLink onClick={onBack} />
    </OnboardingFrame>
  );
}

function SetupJoin({ onDone, onBack }) {
  const ref = useHeadingFocus('join');
  return (
    <OnboardingFrame step={5}>
      <div style={{ textAlign: 'center' }}>
        <div
          style={{
            width: 52,
            height: 52,
            borderRadius: 14,
            margin: '0 auto 20px',
            display: 'grid',
            placeItems: 'center',
            background: c.agencyLight,
            border: `1px solid ${c.agencyBorder}`,
            color: c.agencyText,
            fontWeight: 700,
            fontSize: 20,
          }}
        >
          C
        </div>
        <h1 ref={ref} tabIndex={-1} style={h1}>
          You&apos;re joining {AGENCY.name}
        </h1>
        <p style={lead}>
          You signed up with an @{AGENCY.domain} email, so you&apos;re part of{' '}
          {possessive(AGENCY.name)} team on Balo. 6 colleagues are already here.
        </p>
      </div>
      <div style={{ marginTop: 24 }}>
        <Note tone="agency" icon={Icons.users}>
          You&apos;ll join as a team member without an expert profile. {OWNER.name} @ {AGENCY.name}{' '}
          can make you an admin, so you can manage the team and payout details.
        </Note>
      </div>
      <div style={{ marginTop: 24 }}>
        <Button full onClick={onDone}>
          Continue
        </Button>
      </div>
      <BackLink onClick={onBack} />
    </OnboardingFrame>
  );
}

/** The three ways the "No" branch can't create or join an agency. Nothing is created. */
function SetupRefusal({ kind, onBack }) {
  const ref = useHeadingFocus(kind);
  const copy = {
    personal: {
      title: 'Use your work email to set up an agency',
      body: (
        <>
          An agency on Balo belongs to its company&apos;s email domain. That&apos;s how your
          consultants join it. <strong style={{ color: c.text }}>elena.morris@gmail.com</strong> is
          a personal address.
        </>
      ),
      primary: 'Sign in with my work email',
      secondary: "I'll consult as an independent expert",
    },
    company: {
      title: 'acmeretail.com is set up as a client company',
      body: (
        <>
          Acme Retail uses Balo to hire experts, so its email domain can&apos;t also hold an agency.
          If your firm does both, contact Balo support and we&apos;ll help.
        </>
      ),
      primary: 'Contact Balo support',
      secondary: "I'll consult as an independent expert",
    },
    unverified: {
      title: 'Confirm your email first',
      body: (
        <>
          We sent a link to <strong style={{ color: c.text }}>elena@{AGENCY.domain}</strong>. Balo
          uses your confirmed work email to set up or join your agency.
        </>
      ),
      primary: 'Send the link again',
      secondary: null,
    },
  }[kind];

  return (
    <OnboardingFrame step={5}>
      <div style={{ textAlign: 'center' }}>
        <div
          style={{
            width: 52,
            height: 52,
            borderRadius: 14,
            margin: '0 auto 20px',
            display: 'grid',
            placeItems: 'center',
            background: c.surfaceSubtle,
            border: `1px solid ${c.borderSubtle}`,
          }}
        >
          <Icons.mail size={22} color={c.textSecondary} />
        </div>
        <h1 ref={ref} tabIndex={-1} style={h1}>
          {copy.title}
        </h1>
        <p style={lead}>{copy.body}</p>
      </div>
      <div
        style={{
          marginTop: 28,
          display: 'flex',
          flexDirection: 'column',
          gap: 10,
          maxWidth: 360,
          marginInline: 'auto',
        }}
      >
        <Button full>{copy.primary}</Button>
        {copy.secondary && (
          <Button full variant="secondary">
            {copy.secondary}
          </Button>
        )}
      </div>
      <BackLink onClick={onBack} />
    </OnboardingFrame>
  );
}

// ══════════════════════════════════════════════════════════════════
// THE AGENCY SIDE (member with no expert profile)
// ══════════════════════════════════════════════════════════════════

function NavButton({ item, active, onClick, quiet }) {
  const I = item.icon;
  return (
    <button
      type="button"
      onClick={onClick}
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: 10,
        width: '100%',
        padding: '9px 12px',
        borderRadius: 9,
        border: 'none',
        background: active ? c.primaryLight : 'transparent',
        color: active ? c.primary : quiet ? c.textTertiary : c.textSecondary,
        cursor: 'pointer',
        fontSize: 13,
        fontWeight: active ? 600 : 500,
        textAlign: 'left',
        fontFamily: c.font,
        marginBottom: 2,
      }}
    >
      <I size={16} color={active ? c.primary : c.textTertiary} />
      {item.label}
      {item.badge}
    </button>
  );
}

function Sidebar({ page, onNav, viewer, stage }) {
  const isManager = viewer === 'owner';
  const top = [
    { key: 'dashboard', label: 'Dashboard', icon: Icons.home },
    // BAL-631's Agency lens needs MANAGE_ENGAGEMENT; a base member has no Projects item.
    ...(isManager ? [{ key: 'projects', label: 'Projects', icon: Icons.briefcase }] : []),
  ];
  const needsDetails = isManager && stage.approved > 0 && !stage.details;
  const bottom = [
    {
      key: 'settings',
      label: 'Agency settings',
      icon: Icons.sliders,
      badge: needsDetails ? (
        <span
          title="Payout details needed"
          style={{
            marginLeft: 'auto',
            width: 8,
            height: 8,
            borderRadius: 99,
            background: c.warning,
          }}
        />
      ) : null,
    },
    { key: 'account', label: 'Account', icon: Icons.user },
  ];
  const person = isManager ? OWNER : MEMBER;
  return (
    <aside
      style={{
        width: 232,
        background: c.surface,
        borderRight: `1px solid ${c.border}`,
        display: 'flex',
        flexDirection: 'column',
        flexShrink: 0,
      }}
    >
      <div style={{ padding: '18px 16px 22px', display: 'flex', alignItems: 'center', gap: 10 }}>
        <span style={{ fontSize: 17, fontWeight: 700, color: c.text, letterSpacing: '-0.02em' }}>
          Balo
        </span>
        <span style={{ marginLeft: 'auto' }}>
          <Pill tone="agency">
            <Icons.building size={11} color={c.agencyText} /> Agency
          </Pill>
        </span>
      </div>
      <nav style={{ padding: '0 8px', flex: 1 }} aria-label="Agency">
        {top.map((item) => (
          <NavButton
            key={item.key}
            item={item}
            active={page === item.key}
            onClick={() => onNav(item.key)}
          />
        ))}
      </nav>
      <div style={{ padding: 8, borderTop: `1px solid ${c.borderSubtle}` }}>
        {bottom.map((item) => (
          <NavButton
            key={item.key}
            item={item}
            active={page === item.key}
            quiet
            onClick={() => onNav(item.key)}
          />
        ))}
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '10px 12px 6px' }}>
          <Avatar initials={person.initials} size={30} tone="agency" />
          <div style={{ minWidth: 0 }}>
            <p style={{ margin: 0, fontSize: 13, fontWeight: 600, color: c.text }}>{person.name}</p>
            <p style={{ margin: 0, fontSize: 11.5, color: c.textTertiary }}>
              {isManager ? 'Owner' : 'Member'} · {AGENCY.name}
            </p>
          </div>
        </div>
      </div>
    </aside>
  );
}

function TopBar({ title }) {
  return (
    <div
      style={{
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        padding: '14px 28px',
        borderBottom: `1px solid ${c.borderSubtle}`,
        background: c.surface,
      }}
    >
      <h2 style={{ fontSize: 16, fontWeight: 650, color: c.text, margin: 0 }}>{title}</h2>
      <div
        style={{
          width: 36,
          height: 36,
          borderRadius: 10,
          border: `1px solid ${c.borderSubtle}`,
          display: 'grid',
          placeItems: 'center',
        }}
      >
        <Icons.bell size={17} color={c.textTertiary} />
      </div>
    </div>
  );
}

function AppShell({ page, onNav, viewer, stage, title, children }) {
  return (
    <div
      style={{
        display: 'flex',
        minHeight: 680,
        borderRadius: 16,
        border: `1px solid ${c.border}`,
        overflow: 'hidden',
        background: c.bg,
      }}
    >
      <Sidebar page={page} onNav={onNav} viewer={viewer} stage={stage} />
      <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column' }}>
        <TopBar title={title} />
        <main style={{ padding: '28px 28px 40px', flex: 1 }}>{children}</main>
      </div>
    </div>
  );
}

/* ── Dashboard ────────────────────────────────────────────────── */

function StepRow({ state, title, body, action, last }) {
  const marker = {
    done: { bg: c.agency, bd: c.agency, icon: <Icons.check size={13} color="#fff" /> },
    todo: { bg: c.surface, bd: c.primary, icon: null },
    waiting: {
      bg: c.surfaceSubtle,
      bd: c.border,
      icon: <Icons.clock size={13} color={c.textTertiary} />,
    },
    locked: {
      bg: c.surfaceSubtle,
      bd: c.border,
      icon: <Icons.lock size={12} color={c.textTertiary} />,
    },
  }[state];
  return (
    <div
      style={{
        display: 'flex',
        gap: 14,
        padding: '16px 20px',
        borderBottom: last ? 'none' : `1px solid ${c.borderSubtle}`,
        alignItems: 'flex-start',
      }}
    >
      <span
        style={{
          width: 24,
          height: 24,
          borderRadius: 99,
          background: marker.bg,
          border: `1.5px solid ${marker.bd}`,
          display: 'grid',
          placeItems: 'center',
          flexShrink: 0,
          marginTop: 1,
        }}
      >
        {marker.icon}
      </span>
      <div style={{ flex: 1, minWidth: 0 }}>
        <p
          style={{
            margin: 0,
            fontSize: 14.5,
            fontWeight: 600,
            color: state === 'locked' ? c.textTertiary : c.text,
          }}
        >
          {title}
        </p>
        <div
          style={{ margin: '3px 0 0', fontSize: 13.5, lineHeight: 1.55, color: c.textSecondary }}
        >
          {body}
        </div>
      </div>
      {action}
    </div>
  );
}

function ReadyChecklist({ stage, onNav }) {
  const invitedDone = stage.invited > 0;
  const approvedDone = stage.approved > 0;
  return (
    <Card>
      <div style={{ padding: '18px 20px 14px', borderBottom: `1px solid ${c.borderSubtle}` }}>
        <p style={{ margin: 0, fontSize: 16, fontWeight: 650, color: c.text }}>
          Get {AGENCY.name} ready
        </p>
        <p style={{ margin: '4px 0 0', fontSize: 13.5, color: c.textSecondary }}>
          Three steps before your consultants can be found and paid.
        </p>
      </div>
      <StepRow
        state={invitedDone ? 'done' : 'todo'}
        title="Invite your consultants"
        body={
          invitedDone
            ? `${stage.invited} invited. Anyone with an @${AGENCY.domain} email can also join by applying.`
            : 'They each apply as an expert, and Balo reviews every application.'
        }
        action={
          <Button
            size="sm"
            variant={invitedDone ? 'secondary' : 'primary'}
            onClick={() => onNav('settings', 'team')}
          >
            <Icons.userPlus size={14} color={invitedDone ? c.text : '#fff'} /> Invite
          </Button>
        }
      />
      <StepRow
        state={approvedDone ? 'done' : 'waiting'}
        title={approvedDone ? 'Your first expert is approved' : 'Balo reviews their applications'}
        body={
          approvedDone ? (
            `${PEOPLE.sam.name} @ ${AGENCY.name} was approved.`
          ) : stage.inReview > 0 ? (
            <>{stage.inReview} applications in review. Reviews usually take 2–3 business days.</>
          ) : (
            'Nothing to review yet. This starts when someone applies.'
          )
        }
      />
      <StepRow
        last
        state={stage.details ? 'done' : approvedDone ? 'todo' : 'locked'}
        title="Add payout details"
        body={
          approvedDone
            ? `${PEOPLE.sam.name} can't appear in search until ${AGENCY.name} has payout details.`
            : 'You can add them once one of your experts is approved.'
        }
        action={
          approvedDone ? (
            <Button size="sm" onClick={() => onNav('settings', 'payouts')}>
              Add details
            </Button>
          ) : null
        }
      />
    </Card>
  );
}

function StatTile({ icon: I, label, value, sub, action }) {
  return (
    <Card style={{ padding: '18px 18px 16px', display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <I size={16} color={c.textTertiary} />
        <span style={{ fontSize: 12.5, fontWeight: 600, color: c.textTertiary }}>{label}</span>
      </div>
      <p
        style={{
          margin: 0,
          fontSize: 26,
          fontWeight: 650,
          color: c.text,
          letterSpacing: '-0.02em',
        }}
      >
        {value}
      </p>
      <p style={{ margin: 0, fontSize: 13, color: c.textSecondary, lineHeight: 1.5 }}>{sub}</p>
      {action}
    </Card>
  );
}

function TextLink({ children, onClick }) {
  return (
    <button
      type="button"
      onClick={onClick}
      style={{
        alignSelf: 'flex-start',
        border: 'none',
        background: 'none',
        padding: 0,
        color: c.primary,
        fontSize: 13,
        fontWeight: 600,
        cursor: 'pointer',
        fontFamily: c.font,
        display: 'inline-flex',
        alignItems: 'center',
        gap: 4,
      }}
    >
      {children} <Icons.chevronRight size={14} color={c.primary} />
    </button>
  );
}

function StartConsulting() {
  return (
    <Card style={{ padding: '16px 20px', display: 'flex', alignItems: 'center', gap: 16 }}>
      <div style={{ flex: 1 }}>
        <p style={{ margin: 0, fontSize: 14, fontWeight: 600, color: c.text }}>
          Taking on client work yourself?
        </p>
        <p style={{ margin: '3px 0 0', fontSize: 13.5, color: c.textSecondary }}>
          Apply as an expert. You keep your role at {AGENCY.name}.
        </p>
      </div>
      <Button size="sm" variant="secondary">
        Start consulting
      </Button>
    </Card>
  );
}

function OwnerDashboard({ stage, onNav }) {
  const setupDone = stage.details;
  const team = stage.team.length;
  return (
    <div style={{ maxWidth: 880, display: 'flex', flexDirection: 'column', gap: 20 }}>
      <div>
        <h1 style={{ ...h1, fontSize: 24 }}>Welcome back, {OWNER.first}</h1>
        <p style={{ ...lead, marginTop: 6, fontSize: 14.5 }}>{AGENCY.name} on Balo</p>
      </div>
      {!setupDone && <ReadyChecklist stage={stage} onNav={onNav} />}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 14 }}>
        <StatTile
          icon={Icons.users}
          label="Team"
          value={team}
          sub={
            stage.approved > 0
              ? `${stage.approved} approved expert${stage.approved === 1 ? '' : 's'}, ${stage.inReview} in review`
              : stage.inReview > 0
                ? `${stage.inReview} in review`
                : 'Just you so far'
          }
          action={<TextLink onClick={() => onNav('settings', 'team')}>Team</TextLink>}
        />
        <StatTile
          icon={Icons.briefcase}
          label="Projects in delivery"
          value={stage.live}
          sub={stage.live > 0 ? 'Delivered by your experts' : 'None yet'}
          action={<TextLink onClick={() => onNav('projects')}>Agency view</TextLink>}
        />
        <StatTile
          icon={Icons.card}
          label="Payout details"
          value={stage.details ? 'Added' : '—'}
          sub={
            stage.details
              ? 'Verified. Balo pays earnings here.'
              : stage.approved > 0
                ? 'Needed now'
                : 'Opens once an expert is approved'
          }
          action={<TextLink onClick={() => onNav('settings', 'payouts')}>Payouts</TextLink>}
        />
      </div>
      <StartConsulting />
    </div>
  );
}

function MemberDashboard({ onNav }) {
  return (
    <div style={{ maxWidth: 720, display: 'flex', flexDirection: 'column', gap: 20 }}>
      <div>
        <h1 style={{ ...h1, fontSize: 24 }}>Welcome, {MEMBER.first}</h1>
        <p style={{ ...lead, marginTop: 6, fontSize: 14.5 }}>
          You&apos;re part of {AGENCY.name} on Balo.
        </p>
      </div>
      <Card style={{ padding: '18px 20px' }}>
        <p style={{ margin: 0, fontSize: 14.5, lineHeight: 1.6, color: c.text }}>
          {OWNER.name} manages {possessive(AGENCY.name)} team and payout details. They can make you
          an admin if you need to help run things.
        </p>
        <div style={{ marginTop: 12 }}>
          <TextLink onClick={() => onNav('settings', 'team')}>See the team</TextLink>
        </div>
      </Card>
      <StartConsulting />
    </div>
  );
}

function ProjectsStub() {
  return (
    <Card style={{ padding: 24, maxWidth: 720 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 }}>
        <Pill tone="agency">
          <Icons.building size={11} color={c.agencyText} /> Agency lens
        </Pill>
      </div>
      <p style={{ margin: 0, fontSize: 14.5, lineHeight: 1.6, color: c.text }}>
        Projects opens on BAL-631&apos;s Agency lens: every project your experts are delivering,
        with who is delivering each one. It&apos;s unchanged. See{' '}
        <code style={{ fontSize: 13 }}>agency-engagements.jsx</code>, scenario &ldquo;Admin who
        doesn&apos;t deliver&rdquo;.
      </p>
    </Card>
  );
}

function AccountStub() {
  return (
    <Card style={{ padding: 24, maxWidth: 720 }}>
      <p style={{ margin: 0, fontSize: 14.5, color: c.textSecondary }}>
        The personal Account page, unchanged.
      </p>
    </Card>
  );
}

/* ── Agency settings: Team and Payouts ────────────────────────── */

function Tabs({ tabs, active, onChange }) {
  return (
    <div
      role="tablist"
      style={{ display: 'flex', gap: 4, borderBottom: `1px solid ${c.border}`, marginBottom: 24 }}
    >
      {tabs.map((tab) => {
        const on = tab.key === active;
        return (
          <button
            key={tab.key}
            role="tab"
            aria-selected={on}
            type="button"
            onClick={() => onChange(tab.key)}
            style={{
              border: 'none',
              background: 'none',
              padding: '10px 12px',
              marginBottom: -1,
              borderBottom: `2px solid ${on ? c.primary : 'transparent'}`,
              color: on ? c.text : c.textTertiary,
              fontWeight: on ? 600 : 500,
              fontSize: 14,
              cursor: 'pointer',
              fontFamily: c.font,
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
            }}
          >
            {tab.label}
            {tab.dot && (
              <span style={{ width: 7, height: 7, borderRadius: 99, background: c.warning }} />
            )}
          </button>
        );
      })}
    </div>
  );
}

function MemberStatus({ person }) {
  if (person.status === 'none') {
    return <span style={{ fontSize: 13, color: c.textTertiary }}>Doesn&apos;t consult</span>;
  }
  if (person.status === 'review') {
    return <span style={{ fontSize: 13, color: c.textTertiary }}>Application in progress</span>;
  }
  if (person.status === 'new') {
    return <span style={{ fontSize: 13, color: c.textSecondary }}>New to Balo</span>;
  }
  return (
    <span
      style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 13, color: c.text }}
    >
      <Icons.star size={13} color={c.warning} /> {person.rating}
      <span style={{ color: c.textTertiary }}>({person.reviews})</span>
    </span>
  );
}

function TeamTab({ stage, viewer }) {
  const ids = viewer === 'owner' ? stage.team : ['elena', 'dana', 'sam', 'marcus', 'priya'];
  const me = viewer === 'owner' ? 'elena' : 'marcus';
  return (
    <div style={{ maxWidth: 760 }}>
      <Card>
        <div
          style={{
            padding: '16px 20px',
            borderBottom: `1px solid ${c.borderSubtle}`,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
          }}
        >
          <div>
            <p style={{ margin: 0, fontSize: 15, fontWeight: 650, color: c.text }}>Members</p>
            <p style={{ margin: '2px 0 0', fontSize: 13, color: c.textTertiary }}>
              {ids.length} on {AGENCY.name}
            </p>
          </div>
          {viewer === 'owner' && (
            <Button size="sm">
              <Icons.userPlus size={14} color="#fff" /> Invite
            </Button>
          )}
        </div>
        {ids.map((id, i) => {
          const person = PEOPLE[id];
          return (
            <div
              key={id}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 12,
                padding: '12px 20px',
                borderBottom: i === ids.length - 1 ? 'none' : `1px solid ${c.borderSubtle}`,
              }}
            >
              <Avatar initials={initialsOf(person.name)} size={34} />
              <div style={{ flex: 1, minWidth: 0 }}>
                <p style={{ margin: 0, fontSize: 14, fontWeight: 600, color: c.text }}>
                  {person.name}
                  {id === me && (
                    <span style={{ fontWeight: 400, color: c.textTertiary }}> (you)</span>
                  )}
                </p>
                <p style={{ margin: '1px 0 0', fontSize: 12.5, color: c.textTertiary }}>
                  {person.email}
                </p>
              </div>
              <div style={{ width: 170 }}>
                <MemberStatus person={person} />
              </div>
              <div style={{ width: 70, textAlign: 'right', fontSize: 13, color: c.textSecondary }}>
                {id === 'marcus' ? 'Member' : person.role}
              </div>
            </div>
          );
        })}
      </Card>
      <p style={{ margin: '12px 2px 0', fontSize: 12.5, color: c.textTertiary, lineHeight: 1.5 }}>
        Everything else on this card is BAL-684 and BAL-689, unchanged. The only new value is
        &ldquo;Doesn&apos;t consult&rdquo; for a member with no expert profile, and the base role
        reads &ldquo;Member&rdquo; for them instead of &ldquo;Expert&rdquo;.
      </p>
    </div>
  );
}

function PayoutsHeader({ saved }) {
  return (
    <div style={{ display: 'flex', gap: 14, alignItems: 'flex-start', marginBottom: 20 }}>
      <div
        style={{
          width: 40,
          height: 40,
          borderRadius: 11,
          display: 'grid',
          placeItems: 'center',
          background: 'rgba(79,110,247,.1)',
          flexShrink: 0,
        }}
      >
        <Icons.card size={19} color={c.payouts} />
      </div>
      <div>
        <p style={{ margin: 0, fontSize: 18, fontWeight: 650, color: c.text }}>Payout Details</p>
        <p style={{ margin: '3px 0 0', fontSize: 14, color: c.textSecondary, lineHeight: 1.5 }}>
          {saved
            ? `${possessive(AGENCY.name)} bank details are saved and will be used for payout disbursements.`
            : `Where Balo pays ${possessive(AGENCY.name)} earnings. Balo admin disburses payouts manually after each payout cycle.`}
        </p>
        <p style={{ margin: '8px 0 0', fontSize: 14, color: 'rgba(17,24,39,.8)', lineHeight: 1.5 }}>
          These are {possessive(AGENCY.name)} payout details. Balo pays {AGENCY.name} for all work
          its experts deliver.
        </p>
      </div>
    </div>
  );
}

function PayoutsTab({ stage, viewer }) {
  if (viewer !== 'owner') {
    // PayoutsMemberNote, shipped in BAL-688, unchanged.
    return (
      <div style={{ maxWidth: 720 }}>
        <Card style={{ padding: '20px 24px' }}>
          <p style={{ margin: 0, fontSize: 14, lineHeight: 1.6, color: c.text }}>
            Balo pays {AGENCY.name} for your work. {OWNER.name} manages the payout details.
          </p>
        </Card>
        <p style={{ margin: '12px 2px 0', fontSize: 12.5, color: c.textTertiary }}>
          BAL-688&apos;s member note, unchanged. A member without an expert profile sees the same
          note; &ldquo;for your work&rdquo; becomes &ldquo;for its experts&apos; work&rdquo;.
        </p>
      </div>
    );
  }

  // NEW in BAL-699: a manager on an agency with no approved expert yet.
  if (stage.approved === 0) {
    return (
      <div style={{ maxWidth: 720 }}>
        <PayoutsHeader />
        <Card style={{ padding: '22px 24px' }}>
          <div style={{ display: 'flex', gap: 12 }}>
            <Icons.lock size={18} color={c.textTertiary} style={{ marginTop: 2 }} />
            <div>
              <p style={{ margin: 0, fontSize: 15, fontWeight: 600, color: c.text }}>
                You can add these once one of your experts is approved
              </p>
              <p
                style={{ margin: '6px 0 0', fontSize: 14, lineHeight: 1.6, color: c.textSecondary }}
              >
                Balo reviews every expert before it pays an agency.{' '}
                {stage.inReview > 0
                  ? `${stage.inReview} applications from ${AGENCY.name} are in review now.`
                  : `Nobody from ${AGENCY.name} has applied yet.`}
              </p>
              <div style={{ marginTop: 12 }}>
                <TextLink>
                  {stage.inReview > 0 ? 'See your team' : 'Invite your consultants'}
                </TextLink>
              </div>
            </div>
          </div>
        </Card>
      </div>
    );
  }

  if (!stage.details) {
    return (
      <div style={{ maxWidth: 720 }}>
        <PayoutsHeader />
        <Card style={{ padding: '22px 24px' }}>
          <p
            style={{
              margin: '0 0 6px',
              fontSize: 12,
              fontWeight: 600,
              color: c.textTertiary,
              letterSpacing: '0.04em',
              textTransform: 'uppercase',
            }}
          >
            Bank account country
          </p>
          <div
            style={{
              height: 44,
              borderRadius: 10,
              border: `1px solid ${c.border}`,
              display: 'flex',
              alignItems: 'center',
              padding: '0 14px',
              fontSize: 14,
              color: c.textTertiary,
            }}
          >
            Choose a country
          </div>
          <p style={{ margin: '14px 0 0', fontSize: 12.5, color: c.textTertiary, lineHeight: 1.5 }}>
            The form itself is <code>expert-payouts-page.jsx</code>, unchanged. Only who can reach
            it changes.
          </p>
        </Card>
      </div>
    );
  }

  return (
    <div style={{ maxWidth: 720 }}>
      <PayoutsHeader saved />
      <Card style={{ padding: '20px 24px', display: 'flex', alignItems: 'center', gap: 14 }}>
        <Icons.check size={18} color={c.agency} />
        <div style={{ flex: 1 }}>
          <p style={{ margin: 0, fontSize: 14.5, fontWeight: 600, color: c.text }}>
            Australia · AUD · Bank transfer
          </p>
          <p style={{ margin: '2px 0 0', fontSize: 13, color: c.textTertiary }}>
            BSB •••• 82 · Account •••• 4417 · Verified
          </p>
        </div>
        <Button size="sm" variant="secondary">
          Edit payout details
        </Button>
      </Card>
    </div>
  );
}

function AgencySettings({ tab, onTab, stage, viewer }) {
  const needsDetails = viewer === 'owner' && stage.approved > 0 && !stage.details;
  return (
    <div>
      <Tabs
        tabs={[
          { key: 'team', label: 'Team' },
          { key: 'payouts', label: 'Payouts', dot: needsDetails },
        ]}
        active={tab}
        onChange={onTab}
      />
      {tab === 'team' ? (
        <TeamTab stage={stage} viewer={viewer} />
      ) : (
        <PayoutsTab stage={stage} viewer={viewer} />
      )}
    </div>
  );
}

function AgencySide({ viewer, stageKey, startPage = 'dashboard', startTab = 'team' }) {
  const [page, setPage] = useState(startPage);
  const [tab, setTab] = useState(startTab);
  const stage = STAGES[stageKey];
  const nav = (key, nextTab) => {
    setPage(key);
    if (nextTab) setTab(nextTab);
  };
  const titles = {
    dashboard: 'Dashboard',
    projects: 'Projects',
    settings: 'Agency settings',
    account: 'Account',
  };
  return (
    <AppShell page={page} onNav={nav} viewer={viewer} stage={stage} title={titles[page]}>
      {page === 'dashboard' &&
        (viewer === 'owner' ? (
          <OwnerDashboard stage={stage} onNav={nav} />
        ) : (
          <MemberDashboard onNav={nav} />
        ))}
      {page === 'projects' && <ProjectsStub />}
      {page === 'settings' && (
        <AgencySettings tab={tab} onTab={setTab} stage={stage} viewer={viewer} />
      )}
      {page === 'account' && <AccountStub />}
    </AppShell>
  );
}

// ══════════════════════════════════════════════════════════════════
// BUILD NOTES — the spec beside the picture
// ══════════════════════════════════════════════════════════════════

const NOTES = [
  {
    h: 'Where this lives',
    items: [
      'The agency side is today\'s expert side (BAL-699 §3). For a member with no expert profile the sidebar badge reads Agency (emerald, Building2, as BAL-631\'s lens), the settings item is "Agency settings" with only Team and Payouts, and the dashboard is the agency dashboard here. Profile, Rate, Schedule, Calendar, the setup list and the setup banner never render for them.',
      "Projects opens on BAL-631's Agency lens. BAL-631's build notes already default a holder with no expert profile to that lens. They assumed the person sat in client mode; on the agency side the same rule applies unchanged.",
      'A base member with no expert profile and no MANAGE_ENGAGEMENT has no Projects item: Dashboard, Agency settings, Account.',
      'An owner whose own expert application is still in review sees the normal expert side with Team and Payouts reachable (BAL-699 §3). That case needs no new screen, so it is not drawn here.',
    ],
  },
  {
    h: 'Signup',
    items: [
      'The consulting question follows "Become an Expert" on the intent step, as onboarding step 4. "Yes, I\'ll consult" goes to /expert/apply, unchanged. "No, I\'ll manage my team" goes to the set-up step (5).',
      'The set-up step calls expertAgencyLinkRepository.resolve with the DB-sourced email and verified flag: provision → "Set up {agency}"; join → "You\'re joining {agency}"; solo for a personal or blocked domain → the personal-email refusal; solo because a client company owns the domain → the company-domain refusal; unverified → "Confirm your email first". The refusals create nothing.',
      'The provision summary shows the name resolve suggests. No name field: renaming goes through Balo support, as for any agency.',
      'Write errors are inline on the step (the provision-error scenario), the same pattern as expert-agency-step.jsx. Writes fail closed.',
      '"I\'ll consult as an independent expert" sends them to /expert/apply, where the agency step resolves them to an agency of one as today.',
    ],
  },
  {
    h: 'Dashboard',
    items: [
      'Until the agency has payout details, an owner or admin sees "Get {agency} ready": invite (to Team), review (waiting, never a countdown), payout details (locked until an expert is approved, then a primary action).',
      'The three tiles stay once set-up is done: Team, Projects in delivery (links to the Agency lens), Payout details. No money anywhere on the dashboard.',
      '"Start consulting" sends them to /expert/apply. They keep their role: the agency step finds the agency they already belong to.',
      'The amber dot on Agency settings and on the Payouts tab shows only while an approved expert is waiting on payout details.',
    ],
  },
  {
    h: 'Payouts',
    items: [
      'Gate: MANAGE_BILLING on the agency AND at least one approved expert in the agency. Being an approved expert yourself is no longer required (ADR-1034).',
      'Before an approved expert, the manager sees the lock note instead of the form. It names how many applications are in review, or invites them to bring consultants in.',
      'agency.payout_details_needed loses the line BAL-688 added ("If your own expert application is still being reviewed…") from the email and the in-app notice.',
    ],
  },
  {
    h: 'Copy rules',
    items: [
      'The word "agency" is fine everywhere in this flow: these people chose to run one. A solo consultant still never sees it.',
      'Prospective copy names the agency ("Balo pays Cloudline Partners…"); retrospective copy names the person with "@ {agency}" on first mention ("Sam Ortiz @ Cloudline Partners was approved").',
      'Team list: "Doesn\'t consult" in place of the rating; the base role reads "Member", not "Expert", for someone with no expert profile.',
      'Possessives go through one shared helper: "Cloudline Partners\' payout details", never "Partners\'s". BAL-688 shipped `${name}\'s` in about ten places; BAL-699 §4 lists them.',
    ],
  },
  {
    h: 'Analytics',
    items: [
      "onboarding_step_completed with step 'consulting', value 'yes' | 'no'.",
      "onboarding_completed gains the intent 'agency_admin'.",
      "expert_payouts_tab_viewed keeps viewer 'manager' for these users; agency_has_details tells you who is still waiting.",
    ],
  },
];

function BuildNotes() {
  return (
    <section
      aria-label="Build notes"
      style={{
        maxWidth: 1080,
        margin: '40px auto 0',
        background: c.surface,
        border: `1px solid ${c.border}`,
        borderRadius: 16,
        padding: '24px 28px',
      }}
    >
      <h2 style={{ fontSize: 16, fontWeight: 700, margin: 0, color: c.text }}>Build notes</h2>
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
          gap: '20px 32px',
          marginTop: 16,
        }}
      >
        {NOTES.map((section) => (
          <div key={section.h}>
            <p style={{ margin: '0 0 6px', fontSize: 13.5, fontWeight: 650, color: c.text }}>
              {section.h}
            </p>
            <ul style={{ margin: 0, paddingLeft: 18 }}>
              {section.items.map((item) => (
                <li
                  key={item}
                  style={{
                    fontSize: 13,
                    lineHeight: 1.55,
                    color: c.textSecondary,
                    marginBottom: 6,
                  }}
                >
                  {item}
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
    </section>
  );
}

// ══════════════════════════════════════════════════════════════════
// HARNESS
// ══════════════════════════════════════════════════════════════════

const SCENARIOS = [
  { group: 'Signup', key: 'question', label: 'Consulting question' },
  { group: 'Signup', key: 'provision', label: 'Set up a new agency (owner)' },
  { group: 'Signup', key: 'provisionError', label: 'Set up — write failed' },
  { group: 'Signup', key: 'join', label: "Join the domain's agency" },
  { group: 'Signup', key: 'personal', label: 'Refused — personal email' },
  { group: 'Signup', key: 'company', label: 'Refused — domain is a client company' },
  { group: 'Signup', key: 'unverified', label: 'Refused — email not confirmed' },
  { group: 'Agency side — owner', key: 'fresh', label: 'Dashboard: just set up' },
  { group: 'Agency side — owner', key: 'review', label: 'Dashboard: applications in review' },
  {
    group: 'Agency side — owner',
    key: 'needsDetails',
    label: 'Dashboard: expert approved, payout details needed',
  },
  { group: 'Agency side — owner', key: 'ready', label: 'Dashboard: all set' },
  {
    group: 'Agency side — owner',
    key: 'payoutsLocked',
    label: 'Payouts: before an approved expert',
  },
  { group: 'Agency side — owner', key: 'payoutsForm', label: 'Payouts: form open' },
  { group: 'Agency side — owner', key: 'team', label: 'Team: owner who doesn’t consult' },
  { group: 'Agency side — member', key: 'member', label: 'Dashboard: member who doesn’t consult' },
];

const CAPTIONS = {
  question: 'Onboarding step 4, after "Become an Expert" on the intent step.',
  provision: 'cloudlinepartners.com has no agency on Balo yet, so Elena becomes its owner.',
  provisionError: 'The provision write failed. Nothing was created; retry in place.',
  join: 'Marcus signs up with an @cloudlinepartners.com email; Elena already owns the agency.',
  personal: 'elena.morris@gmail.com cannot hold an agency. Nothing is created.',
  company: 'acmeretail.com belongs to a client company (ADR-1034 known limitation).',
  unverified: 'The email is not confirmed yet. Rare, since WorkOS verifies at sign-in.',
  fresh: 'Elena Morris, owner of Cloudline Partners, no expert profile, nobody invited yet.',
  review: 'Three invited, two applications in review, none approved.',
  needsDetails:
    'Sam Ortiz was approved; the agency has no payout details, so Sam is out of search.',
  ready: 'Payout details added and verified; two projects in delivery.',
  payoutsLocked: 'Agency settings → Payouts while no expert is approved yet.',
  payoutsForm: 'An expert is approved, so the unchanged form opens for Elena.',
  team: 'Agency settings → Team. Elena reads "Doesn\'t consult".',
  member: 'Marcus Webb, base member, no expert profile, no MANAGE_ENGAGEMENT.',
};

const ctrlLabel = {
  fontSize: 11,
  fontWeight: 600,
  color: c.textTertiary,
  textTransform: 'uppercase',
  letterSpacing: '0.04em',
};
const selStyle = {
  height: 40,
  padding: '0 12px',
  borderRadius: 9,
  border: `1px solid ${c.border}`,
  background: c.surface,
  color: c.text,
  fontSize: 13.5,
  fontFamily: c.font,
};

function Stage({ scenario, onScenario, nonce }) {
  switch (scenario) {
    case 'question':
      return (
        <ConsultingQuestion
          onPick={(choice) => {
            if (choice === 'manage') onScenario('provision');
          }}
        />
      );
    case 'provision':
    case 'provisionError':
      return (
        <SetupProvision
          key={nonce}
          error={scenario === 'provisionError'}
          onDone={() => onScenario('fresh')}
          onBack={() => onScenario('question')}
        />
      );
    case 'join':
      return (
        <SetupJoin onDone={() => onScenario('member')} onBack={() => onScenario('question')} />
      );
    case 'personal':
    case 'company':
    case 'unverified':
      return <SetupRefusal kind={scenario} onBack={() => onScenario('question')} />;
    case 'payoutsLocked':
      return (
        <AgencySide
          key={nonce}
          viewer="owner"
          stageKey="review"
          startPage="settings"
          startTab="payouts"
        />
      );
    case 'payoutsForm':
      return (
        <AgencySide
          key={nonce}
          viewer="owner"
          stageKey="needsDetails"
          startPage="settings"
          startTab="payouts"
        />
      );
    case 'team':
      return (
        <AgencySide
          key={nonce}
          viewer="owner"
          stageKey="ready"
          startPage="settings"
          startTab="team"
        />
      );
    case 'member':
      return <AgencySide key={nonce} viewer="member" stageKey="ready" />;
    default:
      return <AgencySide key={`${scenario}-${nonce}`} viewer="owner" stageKey={scenario} />;
  }
}

export default function Prototype() {
  const [scenario, setScenario] = useState('question');
  const [nonce, setNonce] = useState(0);
  const groups = [...new Set(SCENARIOS.map((s) => s.group))];
  const pick = (key) => {
    setScenario(key);
    setNonce((n) => n + 1);
  };

  return (
    <div
      style={{
        minHeight: '100vh',
        background: '#EEF1F5',
        fontFamily: c.font,
        padding: '24px 16px 64px',
        color: c.text,
      }}
    >
      <style>{`
        @import url('https://fonts.googleapis.com/css2?family=Geist:wght@400;500;600;700&display=swap');
        @keyframes balo-spin { to { transform: rotate(360deg); } }
        * { box-sizing: border-box; }
        button:focus-visible { outline: 2px solid ${c.primary}; outline-offset: 2px; }
      `}</style>

      <div
        style={{
          maxWidth: 1080,
          margin: '0 auto 12px',
          background: c.surface,
          border: `1px solid ${c.border}`,
          borderRadius: 14,
          padding: 16,
          display: 'flex',
          flexWrap: 'wrap',
          gap: 16,
          alignItems: 'flex-end',
        }}
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6, flex: 1, minWidth: 300 }}>
          <span style={ctrlLabel}>Scenario</span>
          <select value={scenario} onChange={(e) => pick(e.target.value)} style={selStyle}>
            {groups.map((group) => (
              <optgroup key={group} label={group}>
                {SCENARIOS.filter((s) => s.group === group).map((s) => (
                  <option key={s.key} value={s.key}>
                    {s.label}
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
        </div>
        <button
          type="button"
          onClick={() => setNonce((n) => n + 1)}
          style={{
            ...selStyle,
            cursor: 'pointer',
            fontWeight: 600,
            color: c.primary,
            borderColor: c.primary,
          }}
        >
          ↻ Replay
        </button>
      </div>
      <p
        style={{
          maxWidth: 1080,
          margin: '0 auto 16px',
          color: c.textSecondary,
          fontSize: 12.5,
          textAlign: 'center',
        }}
      >
        {CAPTIONS[scenario]} · BAL-699 · ADR-1034 &ldquo;Members who don&apos;t consult&rdquo;
      </p>

      <div style={{ maxWidth: 1080, margin: '0 auto' }}>
        <Stage scenario={scenario} onScenario={pick} nonce={nonce} />
      </div>

      <BuildNotes />
    </div>
  );
}
