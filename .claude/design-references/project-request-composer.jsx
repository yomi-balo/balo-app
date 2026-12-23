/**
 * project-request-composer.jsx — one input for project requests, and plain progress for clients
 *
 * Design reference. Destination: .claude/design-references/project-request-composer.jsx
 * Tickets: BAL-723 (client progress steps, request-sent screen) and BAL-724 (one input, AI draft
 * from typed text and files). Where this file and a ticket disagree, the ticket wins.
 *
 * WHAT IS BUILT WHEN
 *   BAL-724   Screens `describe` and `question`.
 *   BAL-723   Screens `sent`, `project` and `statuses`.
 *   Later     Screens `refine` and `send`. In BAL-724 a finished draft opens in TODAY'S review
 *             step, with today's editor and pickers, and is submitted from there. The harness
 *             marks both screens "Next release".
 *
 * A PATCH across two surfaces. Everything not shown here stands as it is in the code:
 *   - Request panel   components/balo/project-request/panel/project-request-panel.tsx
 *   - Project page    components/balo/project-request/request-detail-shell.tsx — the stepper only.
 *                     The nudge bar and the brief are drawn for context and do not change.
 *
 * WHY
 *   Clients choose between uploading files and filling in a form before they have said what they
 *   need, and the AI draft only works with files. On the project page they see the eight-step
 *   internal pipeline ("EOIs in", "Prop. req."), which means nothing to them.
 *
 * DECIDED (Yomi, 2026-12-23)
 *   1. Start from one text box, with files by button or by dragging anywhere onto the panel. The
 *      button stays: it is the way in on a phone and by keyboard.
 *   2. The form stays reachable: "Use the form instead".
 *   3. When there is a project but too little about it, Balo asks one question. It never drafts
 *      an invented brief, and never asks a second time.
 *   4. Later release: where an answer is likely, show it as "Assumed" with Change instead of
 *      asking. Only ask when there is no sensible guess.
 *   5. The sent screen stays small: a success banner, where the request is, and what is next.
 *      Tracking lives on the project page.
 *   6. No download-to-share. Clients invite colleagues instead.
 *   7. "Balo is reviewing your brief", never "someone on the Balo team".
 *   8. The sent screen's button is "Go to project".
 *   9. On the project page, clients see five plain steps. The second reads "Under review", because
 *      it also covers the time experts spend reviewing.
 *  10. Voice input is parked.
 *
 * IMPLEMENTATION NOTES (checked against main @ c6958b9)
 *   QUESTION. The model returns the question and its options; the app draws the controls. The app
 *     always adds "Something else" and the free-text box. The question here is an example.
 *   THIN INPUT. This file uses a stand-in rule (few words, no files). In the product the model
 *     decides, through the `needs_detail` outcome.
 *   SIGNED OUT. Typing is open to everyone. "Draft my brief" goes through `onAuthRequired`, and
 *     the text must survive the round trip.
 *   DROP TARGET. The panel shows the overlay, but the whole window must catch a file drop while
 *     the panel is open. Otherwise a near miss opens the file and loses what was typed.
 *   DIRECT REQUESTS. `view.onDirectLeg` requests skip Balo's review and start at `eoi_submitted`,
 *     so they get four steps and name the expert.
 *   SENT SCREEN. On submit, focus moves to the banner so it scrolls into view and is announced.
 *   INVITE CARD. Reuse `InviteComposer` with `bare`; the field here is a stand-in. Show it only
 *     with `MANAGE_MEMBERS` and an eligible company. Don't promise updates: colleagues can open
 *     the project, but `project.eoi_submitted` reaches only the request's creator.
 *   TOKENS. Colours are the app's semantic tokens, copied in so the file runs alone. Use the real
 *     ones, never these values. No gradients, no card shadows.
 *
 * COPY is pending MJ's sign-off.
 *
 * HARNESS  ?screen=describe|question|refine|send|sent|project|statuses
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { Calendar, Check, Clock, Paperclip, Pencil, Upload, X } from 'lucide-react';

/* ------------------------------------------------------------------ */
/* Copy and data                                                       */
/* ------------------------------------------------------------------ */

const COPY = {
  within: 'Usually within one business day',
  dropLimits:
    'PDF, PNG, JPEG, WEBP, TXT or VTT. Up to 4 files, 5 MB each. TXT and VTT up to 500 KB.',
};

const EXPERT = { first: 'Priya' };
const COMPANY = { name: 'Acme', domain: 'acme.com' };

const STARTERS = [
  {
    label: 'Move from HubSpot',
    text: "We're moving our sales team of 25 off HubSpot and onto Salesforce before the new financial year. We need our contacts, deals and email history brought across, and our quoting spreadsheet replaced.",
  },
  {
    label: 'Fix or tidy our org',
    text: 'Our Salesforce org has become hard to use. The main problems are ',
  },
  { label: 'Connect another system', text: 'We need Salesforce to share data with ' },
  {
    label: 'I have an RFP or notes',
    text: "I'm adding a document that explains what we need. The most important part is ",
  },
];

const BRIEF = {
  title: 'Move from HubSpot to Salesforce',
  goal: 'Get a sales team of 25 off HubSpot and working in Salesforce.',
  scope: ['Bring across contacts, deals and email history', 'Replace the quoting spreadsheet'],
};

/** `guess` is the likely answer. It shows as Assumed until the client picks or confirms one. */
const FACTS = [
  {
    key: 'deadline',
    name: 'Deadline',
    guess: 'Before 1 July 2027',
    options: ['Before 1 April 2027', 'Before 1 July 2027', 'No fixed date'],
  },
  {
    key: 'org',
    name: 'Salesforce today',
    guess: 'Already in use',
    options: ['Already in use', 'Bought, not set up', 'Not yet'],
  },
  {
    key: 'size',
    name: 'Contacts',
    guess: null,
    options: ['Under 10,000', '10,000 to 50,000', 'Over 50,000'],
  },
];

const STATUSES = [
  { key: 'requested', short: 'Requested' },
  { key: 'exploratory_meeting_requested', short: 'Exploratory' },
  { key: 'experts_invited', short: 'Invited' },
  { key: 'eoi_submitted', short: 'EOIs in' },
  { key: 'proposal_requested', short: 'Prop. req.' },
  { key: 'proposal_submitted', short: 'Proposals in' },
  { key: 'accepted', short: 'Accepted' },
  { key: 'kickoff_approved', short: 'Kickoff' },
];

const MATCHED_STEPS = [
  'Brief sent',
  'Under review',
  'Meet your experts',
  'Proposals',
  'Project starts',
];
const DIRECT_STEPS = ['Brief sent', `${EXPERT.first} is reviewing`, 'Proposal', 'Project starts'];

/** Which client step each status sits on. One past the end means every step is done. */
const MATCHED_AT = {
  requested: 1,
  exploratory_meeting_requested: 1,
  experts_invited: 1,
  eoi_submitted: 2,
  proposal_requested: 3,
  proposal_submitted: 3,
  accepted: 4,
  kickoff_approved: 5,
};
const DIRECT_AT = {
  requested: 1,
  exploratory_meeting_requested: 1,
  experts_invited: 1,
  eoi_submitted: 1,
  proposal_requested: 2,
  proposal_submitted: 2,
  accepted: 3,
  kickoff_approved: 4,
};

/** Today's client nudges, unchanged (nudge-bar.tsx). Drawn for context only. */
const NUDGES = {
  requested: {
    headline: "We're reviewing your request",
    sub: 'Balo is checking your brief and lining up the right experts — usually within one business day.',
    cta: 'Add more detail',
  },
  exploratory_meeting_requested: {
    headline: 'Book your exploratory call with Balo',
    sub: 'A 20-minute call helps us match you precisely. Pick a time that suits you.',
    cta: 'Book exploratory call',
    action: true,
  },
  experts_invited: {
    headline: 'Experts are reviewing your request',
    sub: "We've invited specialists. Their expressions of interest will appear here as they come in.",
    cta: 'Message Balo',
  },
};

const MAX_FILES = 4;
const isTextFile = (name) => /\.(txt|vtt)$/i.test(name);
const isAllowedFile = (name) => /\.(pdf|png|jpe?g|webp|txt|vtt)$/i.test(name);

/** Stand-in for the model's `needs_detail` outcome. */
const looksThin = (text, files) => files.length === 0 && text.trim().split(/\s+/).length < 8;

/* ------------------------------------------------------------------ */
/* Styles                                                              */
/* ------------------------------------------------------------------ */

const CSS = `
.prc {
  --bg: oklch(1 0 0); --fg: oklch(0.206 0.039 265.5); --muted: oklch(0.968 0.007 247.9);
  --muted-fg: oklch(0.556 0.04 256.8); --border: oklch(0.926 0.013 255); --mist: oklch(0.973 0.006 264);
  --primary: oklch(0.552 0.228 260.9); --primary-deep: oklch(0.488 0.217 264.4);
  --success: oklch(0.623 0.169 149.2); --success-strong: oklch(0.48 0.169 149.2); --success-fg: oklch(1 0 0);
  --warning: oklch(0.77 0.165 70.6); --warning-strong: oklch(0.48 0.165 70.6);
  --danger-strong: oklch(0.5 0.208 25.4);
  background: var(--mist); color: var(--fg); min-height: 100vh; font-size: 16px; line-height: 26px;
  font-family: Geist, ui-sans-serif, system-ui, sans-serif; -webkit-font-smoothing: antialiased;
}
.prc[data-theme='dark'] {
  --bg: oklch(0.177 0.029 265.8); --fg: oklch(0.984 0.003 247.9); --muted: oklch(0.275 0.036 259.7);
  --muted-fg: oklch(0.71 0.035 256.8); --border: oklch(0.275 0.036 259.7); --mist: oklch(0.118 0.018 264.6);
  --primary: oklch(0.626 0.186 259.6); --primary-deep: oklch(0.71 0.15 259.6);
  --success: oklch(0.72 0.192 149.5); --success-strong: oklch(0.72 0.192 149.5); --success-fg: oklch(0.147 0.019 264.6);
  --warning-strong: oklch(0.77 0.165 70.6); --danger-strong: oklch(0.72 0.17 22);
}
.prc *, .prc *::before { box-sizing: border-box; }
.prc h1, .prc h2, .prc h3, .prc p, .prc ul, .prc ol, .prc dl, .prc dd { margin: 0; }
.prc h1, .prc h2, .prc h3 { font-weight: 600; text-wrap: balance; }
.prc h1 { font-size: 24px; line-height: 32px; }
.prc h1.big { font-size: 30px; line-height: 36px; }
.prc h2 { font-size: 18px; line-height: 28px; }
.prc .title { font-size: 24px; line-height: 32px; font-weight: 600; text-wrap: balance; }
.prc h3, .prc dt, .prc .label { font-size: 14px; line-height: 20px; font-weight: 500; }
.prc .small { font-size: 14px; line-height: 20px; }
.prc .soft { color: var(--muted-fg); }
.prc .stack { display: flex; flex-direction: column; }
.prc .row { display: flex; align-items: center; }
.prc .between { justify-content: space-between; }
.prc .wrap { flex-wrap: wrap; }
.prc .two { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; }

.prc .btn {
  display: inline-flex; align-items: center; justify-content: center; gap: 8px; flex: none;
  height: 44px; padding: 0 16px; border: 1px solid transparent; border-radius: 8px;
  background: transparent; color: var(--fg); font: inherit; font-size: 14px; line-height: 20px;
  font-weight: 500; white-space: nowrap; cursor: pointer; transition: background 150ms, transform 150ms;
}
.prc .btn:active { transform: scale(0.97); }
.prc .btn:disabled { opacity: 0.5; cursor: default; }
.prc .btn:hover:not(:disabled) { background: var(--muted); }
.prc .btn.primary { background: var(--primary); color: #fff; padding: 0 20px; }
.prc .btn.primary:hover:not(:disabled) { background: var(--primary-deep); }
.prc .btn.outline { background: var(--bg); border-color: var(--border); }
.prc .btn.link { color: var(--primary); padding: 0 8px; }
.prc .btn.icon { width: 44px; padding: 0; }
.prc .btn.pill { border-radius: 999px; background: var(--muted); }
.prc .choice {
  display: flex; align-items: center; justify-content: space-between; gap: 8px; min-height: 48px;
  padding: 12px 16px; border: 1px solid var(--border); border-radius: 10px; background: var(--bg);
  color: var(--fg); font: inherit; font-size: 14px; line-height: 20px; font-weight: 500;
  text-align: left; cursor: pointer;
}
.prc .on { border-color: var(--primary) !important; background: color-mix(in srgb, var(--primary) 6%, var(--bg)) !important; }
.prc :is(button, input, textarea, a):focus-visible, .prc .filebtn:focus-within {
  outline: none; box-shadow: 0 0 0 3px color-mix(in oklch, var(--primary) 50%, transparent);
}

.prc .panel {
  position: relative; display: flex; flex-direction: column; width: 100%; max-width: 560px;
  min-height: 860px; margin: 0 auto; background: var(--bg); border: 1px solid var(--border);
}
.prc .panel > header { padding: 16px 28px; border-bottom: 1px solid var(--border); }
.prc .panel > main { flex: 1; display: flex; flex-direction: column; gap: 24px; padding: 32px 28px; }
.prc .panel > footer { gap: 16px; padding: 16px 28px; border-top: 1px solid var(--border); }
.prc .steps { gap: 10px; font-size: 14px; line-height: 20px; font-weight: 500; }
.prc .steps i { width: 20px; height: 1px; background: var(--border); }
.prc .num {
  width: 24px; height: 24px; border-radius: 50%; display: grid; place-items: center;
  background: var(--muted); font-size: 12px;
}
.prc .num.done, .prc .num.now { background: var(--primary); color: #fff; }

.prc .card { background: var(--bg); border: 1px solid var(--border); border-radius: 16px; }
.prc .card.hi { border-color: color-mix(in srgb, var(--primary) 40%, var(--bg)); }
.prc .field {
  width: 100%; border: 1px solid var(--border); border-radius: 16px; background: transparent;
  color: var(--fg); font: inherit; resize: none; outline: none;
}
.prc .field::placeholder { color: var(--muted-fg); opacity: 1; }
.prc .box:focus-within { border-color: var(--primary); }
.prc .box .field { border: 0; height: 200px; padding: 20px 20px 8px; box-shadow: none !important; }
.prc .badge {
  display: inline-flex; padding: 2px 8px; border: 1px solid; border-radius: 999px;
  font-size: 12px; line-height: 16px; font-weight: 500; white-space: nowrap;
}
.prc .badge.assumed {
  color: var(--warning-strong); border-color: color-mix(in srgb, var(--warning) 40%, transparent);
  background: color-mix(in srgb, var(--warning) 15%, transparent);
}
.prc .badge.progress {
  color: var(--primary-deep); border-color: color-mix(in srgb, var(--primary) 25%, transparent);
  background: color-mix(in srgb, var(--primary) 8%, transparent);
}
.prc .facts > div { border-bottom: 1px solid var(--border); }
.prc .facts > div:first-child { border-top: 1px solid var(--border); }
.prc .fact { display: grid; grid-template-columns: 120px minmax(0, 1fr) auto auto; align-items: center; column-gap: 12px; min-height: 56px; }
.prc dl { display: grid; grid-template-columns: 128px minmax(0, 1fr); gap: 12px; line-height: 24px; }
.prc dt { line-height: 24px; }
.prc .drop {
  position: absolute; inset: 0; padding: 16px; pointer-events: none;
  background: color-mix(in srgb, var(--bg) 94%, transparent);
}
.prc .drop > div {
  height: 100%; display: flex; flex-direction: column; align-items: center; justify-content: center;
  gap: 12px; padding: 32px; text-align: center; border: 2px dashed var(--primary); border-radius: 16px;
  background: color-mix(in srgb, var(--primary) 6%, transparent);
}
.prc .banner {
  display: flex; align-items: flex-start; gap: 16px; padding: 24px; border-radius: 16px; outline: none;
  border: 1px solid color-mix(in srgb, var(--success) 35%, transparent);
  background: color-mix(in srgb, var(--success) 10%, var(--bg));
}
.prc .dot { width: 28px; height: 28px; flex: none; border-radius: 50%; display: grid; place-items: center; border: 2px solid var(--border); background: var(--bg); }
.prc .dot.done { border: 0; background: var(--success-strong); color: var(--success-fg); }
.prc .dot.now { border-color: var(--primary); }
.prc .dot.now::before { content: ''; width: 12px; height: 12px; border-radius: 50%; background: var(--primary); }
.prc .track { list-style: none; padding: 0; }
.prc .track li { display: flex; gap: 16px; }
.prc .track .rail { display: flex; flex-direction: column; align-items: center; }
.prc .track .rail i { flex: 1; width: 2px; min-height: 20px; background: var(--border); }
.prc .track .rail .dot.done + i { background: var(--success-strong); }
.prc .track li > div { flex: 1; min-width: 0; padding: 1px 0 20px; }
.prc .track li:last-child > div { padding-bottom: 0; }

.prc .client-steps { display: grid; list-style: none; padding: 0; }
.prc .client-steps li {
  position: relative; display: flex; flex-direction: column; align-items: center; gap: 8px;
  min-width: 0; padding: 0 4px; text-align: center; font-size: 14px; line-height: 20px;
}
.prc .client-steps li + li::before {
  content: ''; position: absolute; top: 13px; left: calc(-50% + 20px); width: calc(100% - 40px);
  height: 2px; background: var(--border);
}
.prc .client-steps li.reached + li.reached::before { background: var(--success-strong); }
.prc .client-steps li.next { color: var(--muted-fg); }
.prc .client-steps li.now { font-weight: 600; }
.prc .page { max-width: 1040px; margin: 0 auto; padding: 24px; display: flex; flex-direction: column; gap: 24px; }
.prc .status-row { display: grid; grid-template-columns: 200px minmax(0, 1fr); gap: 24px; align-items: center; padding: 24px 0; border-top: 1px solid var(--border); }
.prc .sr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
.prc .harness { display: flex; flex-wrap: wrap; gap: 12px 20px; padding: 12px 16px; border-bottom: 1px dashed var(--border); font-size: 13px; line-height: 18px; }
.prc .harness label { display: inline-flex; align-items: center; gap: 6px; }
.prc .harness select { font: inherit; padding: 4px 6px; background: var(--bg); color: var(--fg); border: 1px solid var(--border); border-radius: 6px; }
.prc .note { max-width: 560px; margin: 0 auto; padding: 12px 28px; font-size: 13px; line-height: 18px; }
@media (max-width: 600px) {
  .prc .client-steps li { font-size: 12px; line-height: 16px; padding: 0 2px; }
  .prc .client-steps li + li::before { left: calc(-50% + 17px); width: calc(100% - 34px); }
  .prc .status-row { grid-template-columns: minmax(0, 1fr); gap: 16px; }
  .prc .panel > header, .prc .panel > main, .prc .panel > footer { padding-inline: 16px; }
  .prc .steps { gap: 6px; }
  .prc .steps i { width: 8px; }
  .prc .fact { grid-template-columns: minmax(0, 1fr) auto auto; padding: 8px 0; }
  .prc .fact > :first-child { grid-column: 1 / -1; }
}
@media (prefers-reduced-motion: reduce) { .prc .btn { transition: none; } .prc .btn:active { transform: none; } }
`;

/* ------------------------------------------------------------------ */
/* Shared pieces                                                       */
/* ------------------------------------------------------------------ */

const PANEL_STEPS = ['Describe', 'Refine', 'Send'];

function Panel({ step, allDone = false, footer, children, ...handlers }) {
  return (
    <div className="panel" {...handlers}>
      <header className="row between">
        <div className="row steps">
          {PANEL_STEPS.map((label, i) => {
            const done = allDone || i < step;
            return (
              <span key={label} className="row" style={{ gap: 'inherit' }}>
                {i > 0 && <i aria-hidden="true" />}
                <span className={`num ${done ? 'done' : i === step ? 'now' : ''}`}>
                  {done ? <Check size={14} strokeWidth={3} aria-label="Done" /> : i + 1}
                </span>
                <span className={i === step ? '' : 'soft'}>{label}</span>
              </span>
            );
          })}
        </div>
        <button type="button" className="btn icon" aria-label="Close">
          <X size={16} aria-hidden="true" />
        </button>
      </header>
      {children}
      <footer className="row between">{footer}</footer>
    </div>
  );
}

function BriefBody({ facts }) {
  return (
    <>
      <div className="stack" style={{ gap: 6 }}>
        <h3>Goal</h3>
        <p>{BRIEF.goal}</p>
      </div>
      <div className="stack" style={{ gap: 6 }}>
        <h3>What&apos;s included</h3>
        <ul style={{ paddingLeft: 20 }}>
          {BRIEF.scope.map((item) => (
            <li key={item}>{item}</li>
          ))}
        </ul>
      </div>
      {facts && (
        <dl style={{ paddingTop: 20, borderTop: '1px solid var(--border)' }}>
          {facts.map(([name, value]) => (
            <FactPair key={name} name={name} value={value} />
          ))}
        </dl>
      )}
    </>
  );
}

function FactPair({ name, value }) {
  return (
    <>
      <dt>{name}</dt>
      <dd>{value}</dd>
    </>
  );
}

const factPairs = (answers) => [
  ...FACTS.map((f) => [f.name, answers[f.key] ?? f.guess ?? 'Not given yet']),
  ['Type of work', 'Migration, Implementation'],
  ['Products', 'Sales Cloud, Revenue Cloud'],
];

/* ------------------------------------------------------------------ */
/* 1. Describe (BAL-724)                                               */
/* ------------------------------------------------------------------ */

function DescribeScreen({ text, setText, forceDrag, onDraft }) {
  const [files, setFiles] = useState([]);
  const [error, setError] = useState('');
  const [dragging, setDragging] = useState(false);
  const depth = useRef(0);
  const ready = text.trim() !== '' || files.length > 0;

  const addFiles = useCallback(
    (list) => {
      const next = [...files];
      const problems = [];
      for (const file of Array.from(list)) {
        const isText = isTextFile(file.name);
        const limit = isText ? 500_000 : 5 * 1024 * 1024;
        if (!isAllowedFile(file.name)) {
          problems.push(`${file.name} isn't a file type we can read.`);
        } else if (file.size > limit) {
          problems.push(`${file.name} is over ${isText ? '500 KB' : '5 MB'}.`);
        } else if (next.length >= MAX_FILES) {
          problems.push('You can add up to 4 files.');
          break;
        } else {
          next.push({ id: `${file.name}-${file.size}-${next.length}`, name: file.name });
        }
      }
      setFiles(next);
      setError(problems.join(' '));
    },
    [files]
  );

  // The whole window catches a drop, so a near miss never opens the file.
  useEffect(() => {
    const stop = (event) => event.preventDefault();
    window.addEventListener('dragover', stop);
    window.addEventListener('drop', stop);
    return () => {
      window.removeEventListener('dragover', stop);
      window.removeEventListener('drop', stop);
    };
  }, []);

  const hasFiles = (event) => Array.from(event.dataTransfer.types).includes('Files');

  return (
    <Panel
      step={0}
      onDragEnter={(event) => {
        if (!hasFiles(event)) return;
        depth.current += 1;
        setDragging(true);
      }}
      onDragLeave={(event) => {
        if (!hasFiles(event)) return;
        depth.current = Math.max(0, depth.current - 1);
        if (depth.current === 0) setDragging(false);
      }}
      onDrop={(event) => {
        if (!hasFiles(event)) return;
        event.preventDefault();
        depth.current = 0;
        setDragging(false);
        addFiles(event.dataTransfer.files);
      }}
      footer={
        <>
          <span className="small soft">Nothing is sent until you approve it.</span>
          <button type="button" className="btn link">
            Use the form instead
          </button>
        </>
      }
    >
      <main style={{ gap: 32 }}>
        <div className="stack" style={{ gap: 12 }}>
          <h1 className="big">
            <label htmlFor="need">What do you need done in Salesforce?</label>
          </h1>
          <p className="soft">
            Write it however you like. We&apos;ll turn it into a brief for you to check.
          </p>
        </div>

        <div className="stack" style={{ gap: 12 }}>
          <div className="card box">
            <textarea
              id="need"
              className="field"
              value={text}
              onChange={(event) => setText(event.target.value)}
              placeholder="For example: what's not working today, who it affects, and when you need it sorted."
            />
            {files.length > 0 && (
              <div className="row wrap" style={{ gap: 8, padding: '8px 20px' }}>
                {files.map((file) => (
                  <button
                    key={file.id}
                    type="button"
                    className="btn pill"
                    aria-label={`Remove ${file.name}`}
                    onClick={() => setFiles(files.filter((f) => f.id !== file.id))}
                  >
                    {file.name}
                    <X size={16} aria-hidden="true" />
                  </button>
                ))}
              </div>
            )}
            <div className="row between" style={{ gap: 12, padding: 12 }}>
              <label className="btn filebtn" style={{ position: 'relative' }}>
                <input
                  type="file"
                  multiple
                  className="sr"
                  accept=".pdf,.png,.jpg,.jpeg,.webp,.txt,.vtt"
                  onChange={(event) => {
                    addFiles(event.target.files);
                    event.target.value = '';
                  }}
                />
                <Paperclip size={16} aria-hidden="true" />
                Add files
              </label>
              <button
                type="button"
                className="btn primary"
                disabled={!ready}
                onClick={() => onDraft(looksThin(text, files))}
              >
                Draft my brief
              </button>
            </div>
          </div>
          <p className="small soft">
            You can also drag files anywhere onto this panel for more context.
          </p>
          {error && (
            <p className="small" role="alert" style={{ color: 'var(--danger-strong)' }}>
              {error}
            </p>
          )}
        </div>

        {text === '' && (
          <div className="stack" style={{ gap: 12 }}>
            <h3>Or start from one of these</h3>
            <div className="two">
              {STARTERS.map((starter) => (
                <button
                  key={starter.label}
                  type="button"
                  className="choice"
                  onClick={() => setText(starter.text)}
                >
                  {starter.label}
                </button>
              ))}
            </div>
          </div>
        )}
      </main>
      {(dragging || forceDrag) && (
        <div className="drop">
          <div>
            <Upload size={40} strokeWidth={1.5} color="var(--primary)" aria-hidden="true" />
            <p className="title">Drop files to add them</p>
            <p className="small" style={{ maxWidth: 320 }}>
              {COPY.dropLimits}
            </p>
          </div>
        </div>
      )}
    </Panel>
  );
}

/* ------------------------------------------------------------------ */
/* 2. One follow-up question (BAL-724)                                 */
/* ------------------------------------------------------------------ */

function QuestionScreen({ text, onEdit, onDraft }) {
  const [picked, setPicked] = useState([]);
  const [more, setMore] = useState('');
  // The first three come from the model. "Something else" is always added by the app.
  const options = ['Sales', 'Marketing', 'Customer service', 'Something else'];
  const toggle = (option) =>
    setPicked((now) => (now.includes(option) ? now.filter((o) => o !== option) : [...now, option]));

  return (
    <Panel
      step={0}
      footer={
        <>
          <button type="button" className="btn link">
            Use the form instead
          </button>
          <button
            type="button"
            className="btn primary"
            disabled={picked.length === 0 && more.trim() === ''}
            onClick={onDraft}
          >
            Draft my brief
          </button>
        </>
      }
    >
      <main style={{ gap: 32 }}>
        <div
          className="row between card"
          style={{ gap: 16, padding: '8px 8px 8px 20px', borderRadius: 10 }}
        >
          <span>{text.trim() || 'Migrate from Hubspot to'}</span>
          <button type="button" className="btn" onClick={onEdit}>
            Edit
          </button>
        </div>
        <div className="stack" style={{ gap: 8 }}>
          <h1>Tell us a little more first</h1>
          <p className="soft">
            We take it you&apos;re moving from HubSpot to Salesforce. One detail is enough for a
            first draft.
          </p>
        </div>
        <div role="group" aria-labelledby="question" className="stack" style={{ gap: 12 }}>
          <div className="stack" style={{ gap: 4 }}>
            <h2 id="question">What do you use HubSpot for today?</h2>
            <p className="small soft">Choose all that apply.</p>
          </div>
          <div className="two">
            {options.map((option) => {
              const on = picked.includes(option);
              return (
                <button
                  key={option}
                  type="button"
                  className={`choice ${on ? 'on' : ''}`}
                  aria-pressed={on}
                  onClick={() => toggle(option)}
                >
                  {option}
                  {on && <Check size={16} color="var(--primary)" aria-hidden="true" />}
                </button>
              );
            })}
          </div>
        </div>
        <div className="stack" style={{ gap: 12 }}>
          <h2>
            <label htmlFor="more">Anything else that would help?</label>
          </h2>
          <textarea
            id="more"
            className="field"
            style={{ height: 104, padding: '16px 20px' }}
            value={more}
            onChange={(event) => setMore(event.target.value)}
            placeholder="For example: how many people use it, or when you need to move."
          />
        </div>
      </main>
    </Panel>
  );
}

/* ------------------------------------------------------------------ */
/* 3. Refine (next release)                                            */
/* ------------------------------------------------------------------ */

function RefineScreen({ answers, setAnswers, onBack, onNext }) {
  const [asked, setAsked] = useState(answers.size !== undefined);
  const [openKey, setOpenKey] = useState(null);
  const [tags, setTags] = useState(['Migration', 'Implementation', 'Sales Cloud', 'Revenue Cloud']);
  const answer = (key, value) => {
    setAnswers({ ...answers, [key]: value });
    setOpenKey(null);
    if (key === 'size') setAsked(true);
  };

  return (
    <Panel
      step={1}
      footer={
        <>
          <button type="button" className="btn outline" onClick={onBack}>
            Back
          </button>
          <button type="button" className="btn primary" onClick={onNext}>
            Review and send
          </button>
        </>
      }
    >
      <main>
        <div className="stack" style={{ gap: 8 }}>
          <h1>Here&apos;s your draft brief</h1>
          <p className="soft">
            Change anything that isn&apos;t right. One quick answer will help us find a better
            match.
          </p>
        </div>

        <section
          aria-live="polite"
          className="card hi stack"
          style={{
            gap: 16,
            padding: 20,
            background: 'color-mix(in srgb, var(--primary) 5%, var(--bg))',
          }}
        >
          {asked ? (
            <div>
              <h2>That&apos;s all we need</h2>
              <p className="small">Your brief below is up to date.</p>
            </div>
          ) : (
            <>
              <div className="row between" style={{ gap: 16, alignItems: 'flex-start' }}>
                <div className="stack" style={{ gap: 4 }}>
                  <span className="small">One quick question</span>
                  <h2>Roughly how many contacts are in HubSpot?</h2>
                </div>
                <button
                  type="button"
                  className="btn link"
                  style={{ margin: '-10px -8px 0 0' }}
                  onClick={() => setAsked(true)}
                >
                  Skip
                </button>
              </div>
              <div className="row wrap" style={{ gap: 8 }}>
                {FACTS[2].options.map((option) => (
                  <button
                    key={option}
                    type="button"
                    className="btn outline"
                    onClick={() => answer('size', option)}
                  >
                    {option}
                  </button>
                ))}
              </div>
            </>
          )}
        </section>

        <section className="card">
          <div
            className="row between"
            style={{ padding: '16px 16px 16px 24px', borderBottom: '1px solid var(--border)' }}
          >
            <h2>{BRIEF.title}</h2>
            <button type="button" className="btn">
              <Pencil size={16} aria-hidden="true" />
              Edit
            </button>
          </div>
          <div className="stack" style={{ gap: 24, padding: 24 }}>
            <BriefBody />
            <div className="facts">
              {FACTS.map((fact) => {
                const value = answers[fact.key] ?? fact.guess;
                const open = openKey === fact.key;
                const action = open ? 'Close' : value ? 'Change' : 'Add';
                return (
                  <div key={fact.key}>
                    <div className="fact">
                      <span className="label">{fact.name}</span>
                      <span className={value ? '' : 'soft'}>{value ?? 'Not given yet'}</span>
                      <span>
                        {!answers[fact.key] && fact.guess && (
                          <span className="badge assumed">Assumed</span>
                        )}
                      </span>
                      <span>
                        {(fact.key !== 'size' || asked) && (
                          <button
                            type="button"
                            className="btn link"
                            aria-expanded={open}
                            aria-label={`${action} ${fact.name}`}
                            onClick={() => setOpenKey(open ? null : fact.key)}
                          >
                            {action}
                          </button>
                        )}
                      </span>
                    </div>
                    {open && (
                      <div className="row wrap" style={{ gap: 8, padding: '4px 0 16px' }}>
                        {fact.options.map((option) => (
                          <button
                            key={option}
                            type="button"
                            className={`btn outline ${option === value ? 'on' : ''}`}
                            aria-pressed={option === value}
                            onClick={() => answer(fact.key, option)}
                          >
                            {option}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
            <div className="stack" style={{ gap: 10 }}>
              <div className="row between">
                <h3>Type of work and products</h3>
                <span className="small soft">Suggested by Balo</span>
              </div>
              <div className="row wrap" style={{ gap: 8 }}>
                {tags.map((tag) => (
                  <button
                    key={tag}
                    type="button"
                    className="btn pill"
                    aria-label={`Remove ${tag}`}
                    onClick={() => setTags(tags.filter((t) => t !== tag))}
                  >
                    {tag}
                    <X size={16} aria-hidden="true" />
                  </button>
                ))}
                <button type="button" className="btn link">
                  Add
                </button>
              </div>
            </div>
          </div>
        </section>
      </main>
    </Panel>
  );
}

/* ------------------------------------------------------------------ */
/* 4. Send (next release)                                              */
/* ------------------------------------------------------------------ */

function SendScreen({ answers, onBack, onSend }) {
  return (
    <Panel
      step={2}
      footer={
        <>
          <button type="button" className="btn outline" onClick={onBack}>
            Back
          </button>
          <button type="button" className="btn primary" onClick={onSend}>
            Send to Balo
          </button>
        </>
      }
    >
      <main>
        <div className="stack" style={{ gap: 8 }}>
          <h1>Ready to send to Balo?</h1>
          <p className="soft">This is exactly what our team will read.</p>
        </div>
        <article className="card stack" style={{ gap: 20, padding: 28 }}>
          <h2 className="title">{BRIEF.title}</h2>
          <BriefBody facts={factPairs(answers)} />
        </article>
        {!answers.deadline && (
          <div
            className="row between"
            style={{
              gap: 16,
              padding: '12px 12px 12px 20px',
              borderRadius: 10,
              border: '1px solid color-mix(in srgb, var(--warning) 40%, transparent)',
              background: 'color-mix(in srgb, var(--warning) 10%, var(--bg))',
            }}
          >
            <span className="small">
              We read &quot;new financial year&quot; as 1 July. Is that right?
            </span>
            <button type="button" className="btn" onClick={onBack}>
              Change
            </button>
          </div>
        )}
        <section className="stack" style={{ gap: 12 }}>
          <h2>What happens next</h2>
          <ol className="stack" style={{ gap: 6, paddingLeft: 20 }}>
            <li>Balo reviews your brief.</li>
            <li>We introduce you to a matched expert, usually within one business day.</li>
          </ol>
        </section>
      </main>
    </Panel>
  );
}

/* ------------------------------------------------------------------ */
/* 5. Sent (BAL-723)                                                   */
/* ------------------------------------------------------------------ */

function SentScreen({ direct, canInvite, answers, onProject }) {
  const banner = useRef(null);
  useEffect(() => banner.current?.focus(), []);
  const steps = direct
    ? ['Brief sent', `${EXPERT.first} is reviewing your brief`, 'Get your proposal']
    : ['Brief sent', 'Balo is reviewing your brief', 'Meet your matched expert'];

  return (
    <Panel
      step={2}
      allDone
      footer={
        <button
          type="button"
          className="btn primary"
          style={{ marginLeft: 'auto' }}
          onClick={onProject}
        >
          Go to project
        </button>
      }
    >
      <main>
        <div ref={banner} tabIndex={-1} role="status" className="banner">
          <span className="dot done" style={{ width: 40, height: 40 }}>
            <Check size={22} strokeWidth={2.5} aria-hidden="true" />
          </span>
          <div className="stack" style={{ gap: 4 }}>
            <h1>Your brief is with {direct ? EXPERT.first : 'Balo'}</h1>
            <p>{direct ? 'Great start.' : "Great start. We'll take it from here."}</p>
          </div>
        </div>

        <section className="stack" style={{ gap: 16 }}>
          <h2>Progress</h2>
          <ol className="track">
            {steps.map((label, i) => (
              <li key={label} aria-current={i === 1 ? 'step' : undefined}>
                <span className="rail" aria-hidden="true">
                  <span className={`dot ${['done', 'now', ''][i]}`}>
                    {i === 0 && <Check size={16} strokeWidth={3} />}
                  </span>
                  {i < 2 && <i />}
                </span>
                <div>
                  <div className="row between" style={{ gap: 12 }}>
                    <span style={{ fontWeight: i === 1 ? 600 : 400 }}>{label}</span>
                    {i === 1 && <span className="badge progress">In progress</span>}
                  </div>
                  {i === 2 && <p className="small soft">{COPY.within}</p>}
                </div>
              </li>
            ))}
          </ol>
        </section>

        {canInvite && <InviteCard />}

        <article className="card stack" style={{ gap: 20, padding: 28 }}>
          <h2 className="title">{BRIEF.title}</h2>
          <BriefBody facts={factPairs(answers)} />
        </article>
      </main>
    </Panel>
  );
}

/** Stand-in for InviteComposer with `bare`. Production reuses that component and its checks. */
function InviteCard() {
  const [value, setValue] = useState('');
  const [sent, setSent] = useState([]);
  const [error, setError] = useState('');
  const send = (event) => {
    event.preventDefault();
    const emails = value
      .split(',')
      .map((email) => email.trim().toLowerCase())
      .filter(Boolean);
    const outside = emails.find((email) => !email.endsWith(`@${COMPANY.domain}`));
    if (outside) {
      setError(`${outside} isn't an ${COMPANY.domain} email.`);
      return;
    }
    setSent([...new Set([...sent, ...emails])]);
    setValue('');
  };

  return (
    <form className="card hi stack" style={{ gap: 16, padding: 24 }} onSubmit={send} noValidate>
      <div className="stack" style={{ gap: 4 }}>
        <h2>
          <label htmlFor="invite">Invite colleagues to follow this project</label>
        </h2>
        <p className="small soft">
          They&apos;ll join {COMPANY.name} on Balo and can keep up with the project from here.
        </p>
      </div>
      <div className="row" style={{ gap: 8 }}>
        <input
          id="invite"
          className="field"
          style={{ height: 44, padding: '0 14px', borderRadius: 8, minWidth: 0 }}
          inputMode="email"
          autoComplete="off"
          placeholder={`name@${COMPANY.domain}`}
          value={value}
          onChange={(event) => {
            setValue(event.target.value);
            setError('');
          }}
        />
        <button type="submit" className="btn outline" disabled={value.trim() === ''}>
          Send invite
        </button>
      </div>
      <p
        className={`small ${error || sent.length > 0 ? '' : 'soft'}`}
        aria-live="polite"
        style={error ? { color: 'var(--danger-strong)' } : undefined}
      >
        {error ||
          (sent.length > 0
            ? `Invited ${sent.join(', ')}`
            : `Use their ${COMPANY.domain} email. Separate several with commas.`)}
      </p>
    </form>
  );
}

/* ------------------------------------------------------------------ */
/* 6. Client steps on the project page (BAL-723)                       */
/* ------------------------------------------------------------------ */

function ClientSteps({ status, direct }) {
  const steps = direct ? DIRECT_STEPS : MATCHED_STEPS;
  const at = (direct ? DIRECT_AT : MATCHED_AT)[status];
  return (
    <ol
      className="client-steps"
      aria-label="Project progress"
      style={{ gridTemplateColumns: `repeat(${steps.length}, minmax(0, 1fr))` }}
    >
      {steps.map((label, i) => {
        const state = i < at ? 'done' : i === at ? 'now' : 'next';
        return (
          <li
            key={label}
            className={`${state} ${i <= at ? 'reached' : ''}`}
            aria-current={state === 'now' ? 'step' : undefined}
          >
            <span className={`dot ${state === 'next' ? '' : state}`} aria-hidden="true">
              {state === 'done' && <Check size={16} strokeWidth={3} />}
            </span>
            <span>
              {label}
              {state === 'done' && <span className="sr"> (done)</span>}
            </span>
          </li>
        );
      })}
    </ol>
  );
}

function ProjectScreen({ status, direct, answers }) {
  const nudge = direct ? null : NUDGES[status];
  const Icon = nudge?.action ? Calendar : Clock;
  return (
    <div className="page">
      <nav aria-label="Breadcrumb" className="small soft">
        Projects / {BRIEF.title}
      </nav>
      <section className="card" style={{ padding: '24px 8px' }}>
        <ClientSteps status={status} direct={direct} />
      </section>
      {nudge && (
        <section className="card row wrap" style={{ gap: 16, padding: '20px 24px' }}>
          <Icon size={20} color="var(--primary)" aria-hidden="true" />
          <div style={{ flex: '1 1 280px' }}>
            <strong style={{ fontWeight: 600 }}>{nudge.headline}</strong>
            <p className="small">{nudge.sub}</p>
          </div>
          <button type="button" className={`btn ${nudge.action ? 'primary' : 'outline'}`}>
            {nudge.cta}
          </button>
        </section>
      )}
      <article className="card stack" style={{ gap: 20, padding: 28 }}>
        <h1>{BRIEF.title}</h1>
        <BriefBody facts={factPairs(answers)} />
      </article>
    </div>
  );
}

function StatusesScreen() {
  return (
    <div className="page">
      <h1>What clients see at each status</h1>
      <section className="card" style={{ padding: '0 24px' }}>
        {[false, true].map((direct) => (
          <div key={String(direct)}>
            <h2 style={{ padding: '24px 0 16px' }}>
              {direct ? 'Sent straight to one expert' : 'Matched by Balo'}
            </h2>
            {STATUSES.filter((s) => !direct || STATUSES.indexOf(s) > 2).map((s) => (
              <div key={s.key} className="status-row">
                <span className="label">{s.short}</span>
                <ClientSteps status={s.key} direct={direct} />
              </div>
            ))}
          </div>
        ))}
      </section>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Harness                                                             */
/* ------------------------------------------------------------------ */

const SCREENS = [
  ['describe', '1 Describe'],
  ['question', '1b One question'],
  ['refine', '2 Refine (next release)'],
  ['send', '3 Send (next release)'],
  ['sent', '4 Sent'],
  ['project', '5 Project page'],
  ['statuses', '6 All statuses'],
];

function Pick({ label, value, options, onChange }) {
  return (
    <label>
      {label}
      <select value={value} onChange={(event) => onChange(event.target.value)}>
        {options.map(([key, name]) => (
          <option key={key} value={key}>
            {name}
          </option>
        ))}
      </select>
    </label>
  );
}

const YES_NO = [
  ['yes', 'Yes'],
  ['no', 'No'],
];

function initialScreen() {
  if (typeof window === 'undefined') return 'describe';
  const asked = new URLSearchParams(window.location.search).get('screen');
  return SCREENS.some(([key]) => key === asked) ? asked : 'describe';
}

export default function ProjectRequestComposerReference() {
  const [screen, setScreen] = useState(initialScreen);
  const [theme, setTheme] = useState('light');
  const [text, setText] = useState('');
  const [drag, setDrag] = useState('no');
  const [answers, setAnswers] = useState({});
  const [route, setRoute] = useState('matched');
  const [canInvite, setCanInvite] = useState('yes');
  const [status, setStatus] = useState('requested');
  const direct = route === 'direct';
  const isLater = screen === 'refine' || screen === 'send';

  return (
    <div className="prc" data-theme={theme}>
      <style>{CSS}</style>
      <div className="harness">
        <Pick label="Screen" value={screen} options={SCREENS} onChange={setScreen} />
        <Pick
          label="Theme"
          value={theme}
          options={[
            ['light', 'Light'],
            ['dark', 'Dark'],
          ]}
          onChange={setTheme}
        />
        {screen === 'describe' && (
          <Pick label="Dragging files" value={drag} options={YES_NO} onChange={setDrag} />
        )}
        {(screen === 'sent' || screen === 'project') && (
          <Pick
            label="Request"
            value={route}
            options={[
              ['matched', 'Matched by Balo'],
              ['direct', 'Sent to one expert'],
            ]}
            onChange={setRoute}
          />
        )}
        {screen === 'sent' && (
          <Pick label="Can invite" value={canInvite} options={YES_NO} onChange={setCanInvite} />
        )}
        {screen === 'project' && (
          <Pick
            label="Status"
            value={status}
            options={STATUSES.map((s) => [s.key, s.short])}
            onChange={setStatus}
          />
        )}
      </div>

      {isLater && (
        <p className="note soft">
          Next release. In BAL-724 the draft opens in today&apos;s review step instead.
        </p>
      )}

      {screen === 'describe' && (
        <DescribeScreen
          text={text}
          setText={setText}
          forceDrag={drag === 'yes'}
          onDraft={(thin) => setScreen(thin ? 'question' : 'refine')}
        />
      )}
      {screen === 'question' && (
        <QuestionScreen
          text={text}
          onEdit={() => setScreen('describe')}
          onDraft={() => setScreen('refine')}
        />
      )}
      {screen === 'refine' && (
        <RefineScreen
          answers={answers}
          setAnswers={setAnswers}
          onBack={() => setScreen('describe')}
          onNext={() => setScreen('send')}
        />
      )}
      {screen === 'send' && (
        <SendScreen
          answers={answers}
          onBack={() => setScreen('refine')}
          onSend={() => setScreen('sent')}
        />
      )}
      {screen === 'sent' && (
        <SentScreen
          direct={direct}
          canInvite={canInvite === 'yes'}
          answers={answers}
          onProject={() => setScreen('project')}
        />
      )}
      {screen === 'project' && <ProjectScreen status={status} direct={direct} answers={answers} />}
      {screen === 'statuses' && <StatusesScreen />}
    </div>
  );
}
