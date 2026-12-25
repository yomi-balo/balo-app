/**
 * request-starters-admin.jsx — the Balo-staff page for the starter options clients see
 *
 * Design reference. Destination: .claude/design-references/request-starters-admin.jsx
 * Ticket: BAL-726. Where this file and the ticket disagree, the ticket wins.
 * Canvas: https://claude.ai/artifact/YRSoEgXMgANpzyFJASZTs5
 *
 * NEW PAGE: /admin/config/starters, linked from Config & catalogue. The Describe step itself keeps
 * its layout; only where its four starters come from changes.
 *
 * WHY
 *   The four starters are hardcoded in DESCRIBE_STARTERS. Staff can't change them without a deploy,
 *   and nobody can see what clients ask for most.
 *
 * WHAT IT SETTLES
 *   1. "Clients see these now" is the answer to pins, dates and order combined, so staff never have
 *      to work it out. Active pins first, then live options in admin order, cut at four.
 *   2. A suggestion shows its label, the text it fills in, how many requests and companies are
 *      behind it, and the closest existing option. Its requests are one click away.
 *   3. Merging shows the new count before staff confirm, with the closest option already selected.
 *   4. A merge can be undone. Each request stays matched to its original option and counts follow
 *      `merged_into_id`, so nothing is rewritten in either direction.
 *   5. Clients always see four options. Hide and Merge are disabled on a live option, with the
 *      reason, when only four are live.
 *   6. Pinning says which option it replaces, and when.
 *   7. Hidden and merged options stay known to the matching job, so they aren't suggested again.
 *   8. Hide and Merge for a live option sit inside Edit, not on every row.
 *
 * IMPLEMENTATION NOTES
 *   DIALOGS. Use the app's Dialog, which traps and restores focus. This one only handles Escape.
 *   UNDO. The bar under the heading stands in for the app's toast with an Undo action.
 *   DATES. Pin dates are whole days, first and last included. TODAY is fixed here. Which time zone
 *     a day starts and ends in is for the build to settle; this file does not choose it.
 *   REQUEST LINKS. Each opens the request in the admin project view.
 *   READ-ONLY. Without MANAGE_REQUEST_STARTERS the page shows, but no control that changes it.
 *     Every Server Action re-checks the capability.
 *   SAVING. Every change here is instant and in memory. In the product each one is a Server Action
 *     with a pending state, and each is audited.
 *   TOKENS. Colours are the app's semantic tokens, copied in so the file runs alone. Use the real
 *     ones, never these values. No gradients, no card shadows.
 *
 * Companies, requests and counts are made up. COPY is pending MJ's sign-off, including
 * "Automate manual work".
 *
 * HARNESS  ?state=normal|merge|add|quiet|four|readonly
 */

import { useEffect, useRef, useState } from 'react';
import { ChevronDown, ChevronUp } from 'lucide-react';

/* ------------------------------------------------------------------ */
/* Data                                                                */
/* ------------------------------------------------------------------ */

const TODAY = '2026-12-24';
const LABEL_MAX = 40;
const SLOTS = 4;

/** `days90` and `all` are an option's own matches. Merged options add theirs to their target. */
const OPTIONS = [
  {
    id: 'hubspot',
    status: 'live',
    label: 'Move from HubSpot',
    text: "We're moving off HubSpot and onto Salesforce. The data we need to bring across is",
    days90: 12,
    all: 34,
  },
  {
    id: 'tidy',
    status: 'live',
    label: 'Fix or tidy our org',
    text: 'Our Salesforce org has become hard to use. The main problems are',
    days90: 11,
    all: 52,
  },
  {
    id: 'connect',
    status: 'live',
    label: 'Connect another system',
    text: 'We need Salesforce to share data with',
    days90: 9,
    all: 31,
  },
  {
    id: 'automate',
    status: 'live',
    label: 'Automate manual work',
    text: "We're still doing this by hand and want Salesforce to handle",
    days90: 6,
    all: 19,
  },
  {
    id: 'health',
    status: 'live',
    label: 'Get an org health check',
    text: "We'd like an expert to review our Salesforce org. We're most worried about",
    days90: 2,
    all: 2,
    pin: { from: '2026-12-21', to: '2027-01-31' },
  },
  {
    id: 'duplicates',
    status: 'suggested',
    label: 'Clean up duplicate records',
    text: 'We have duplicate records in Salesforce. They mostly come from',
    days90: 4,
    all: 4,
    companies: 3,
    closest: 'tidy',
    requests: [
      { title: 'Remove duplicate accounts and contacts', meta: 'Harbour Freight Co, 18 Dec' },
      { title: 'Duplicate leads after trade show imports', meta: 'Northline Events, 11 Dec' },
      { title: 'Merge customer records from two teams', meta: 'Fernhill Health, 2 Dec' },
      { title: 'Stop duplicates coming in from web forms', meta: 'Northline Events, 24 Nov' },
    ],
  },
  {
    id: 'agentforce',
    status: 'suggested',
    label: 'Set up Agentforce',
    text: 'We want an AI agent in Salesforce to handle',
    days90: 3,
    all: 3,
    companies: 3,
    requests: [
      { title: 'Agentforce for first-line support', meta: 'Tandem Energy, 20 Dec' },
      { title: 'AI agent to qualify new leads', meta: 'Kite and Co, 15 Dec' },
      { title: 'Try Agentforce with our service team', meta: 'Fernhill Health, 3 Dec' },
    ],
  },
  {
    id: 'hubspot-data',
    status: 'merged',
    mergedInto: 'hubspot',
    label: 'Migrate HubSpot data',
    text: 'We need our HubSpot data moved into Salesforce, including',
    days90: 2,
    all: 4,
    companies: 4,
    closest: 'hubspot',
    requests: [
      { title: 'HubSpot contacts and deals into Sales Cloud', meta: 'Tandem Energy, 9 Dec' },
      { title: 'Bring over five years of HubSpot data', meta: 'Kite and Co, 14 Oct' },
      { title: 'HubSpot data migration', meta: 'Harbour Freight Co, 2 Sep' },
      { title: 'Move marketing lists from HubSpot', meta: 'Fernhill Health, 21 Aug' },
    ],
  },
  {
    id: 'invoice-logo',
    status: 'hidden',
    label: 'Change our invoice logo',
    text: 'We need the logo changed on',
    days90: 1,
    all: 1,
    companies: 1,
    requests: [{ title: 'New logo on our invoices', meta: 'Kite and Co, 28 Nov' }],
  },
];

const MONTHS = 'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split(' ');
const PLACES = ['first', 'second', 'third', 'fourth'];

function day(iso) {
  const [, month, date] = iso.split('-').map(Number);
  return `${date} ${MONTHS[month - 1]}`;
}

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const requests = (n) => plural(n, 'request', 'requests');
const isPinned = (option, date) =>
  Boolean(option.pin) && option.pin.from <= date && date <= option.pin.to;
const isAway = (option) => option.status === 'merged' || option.status === 'hidden';

/** An option's own matches plus those of every option merged into it, however deep. */
function count(options, option, key) {
  return options
    .filter((other) => other.mergedInto === option.id)
    .reduce((sum, other) => sum + count(options, other, key), option[key]);
}

/** What clients see on a date: active pins first, then live options in admin order. */
function shownOn(options, date) {
  const live = options.filter((option) => option.status === 'live');
  return [
    ...live.filter((option) => isPinned(option, date)),
    ...live.filter((option) => !isPinned(option, date)),
  ].slice(0, SLOTS);
}

function describePin(options, option) {
  const { from, to } = option.pin;
  if (!from || !to || from > to) return 'The last day must be on or after the first day.';
  const date = from < TODAY ? TODAY : from;
  const after = shownOn(options, date);
  if (!after.some((other) => other.id === option.id)) {
    return "Four options are already pinned then, so clients won't see this one.";
  }
  const before = shownOn(
    options.map((other) => (other.id === option.id ? { ...other, pin: null } : other)),
    date
  );
  const replaced = before.find((other) => !after.some((kept) => kept.id === other.id));
  const dates = `from ${day(from)} to ${day(to)}`;
  return replaced
    ? `Takes the place of “${replaced.label}” ${dates}.`
    : `Moves to the front ${dates}.`;
}

/* ------------------------------------------------------------------ */
/* Styles                                                              */
/* ------------------------------------------------------------------ */

const CSS = `
.rsa {
  --bg: oklch(1 0 0); --fg: oklch(0.206 0.039 265.5); --muted: oklch(0.968 0.007 247.9);
  --muted-fg: oklch(0.556 0.04 256.8); --border: oklch(0.926 0.013 255);
  --primary: oklch(0.552 0.228 260.9); --primary-deep: oklch(0.488 0.217 264.4);
  background: var(--bg); color: var(--fg); min-height: 100vh; font-size: 14px; line-height: 20px;
  font-family: Geist, ui-sans-serif, system-ui, sans-serif; -webkit-font-smoothing: antialiased;
}
.rsa[data-theme='dark'] {
  --bg: oklch(0.147 0.019 264.6); --fg: oklch(0.984 0.003 247.9); --muted: oklch(0.275 0.036 259.7);
  --muted-fg: oklch(0.71 0.035 256.8); --border: oklch(0.275 0.036 259.7);
  --primary: oklch(0.626 0.186 259.6); --primary-deep: oklch(0.71 0.15 259.6);
  color-scheme: dark;
}
.rsa * { box-sizing: border-box; }
.rsa :is(h1, h2, h3, p, ul, fieldset) { margin: 0; padding: 0; }
.rsa :is(h1, h2, h3) { font-weight: 600; text-wrap: balance; }
.rsa h1 { font-size: 24px; line-height: 32px; }
.rsa h2 { font-size: 18px; line-height: 28px; }
.rsa h3 { font-size: 16px; line-height: 24px; }
.rsa ul { list-style: none; }
.rsa a { color: var(--primary); }
.rsa .soft { color: var(--muted-fg); }
.rsa .strong { font-weight: 500; }
.rsa .stack { display: flex; flex-direction: column; }
.rsa .row { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.rsa .between { justify-content: space-between; gap: 16px; }
.rsa .page { max-width: 1088px; margin: 0 auto; padding: 40px 24px 64px; gap: 48px; }

.rsa .btn {
  display: inline-flex; align-items: center; justify-content: center; flex: none;
  height: 44px; padding: 0 16px; border: 1px solid transparent; border-radius: 8px;
  background: transparent; color: var(--fg); font: inherit; font-weight: 500; white-space: nowrap;
  cursor: pointer; transition: background 150ms, transform 150ms;
}
.rsa .btn:active { transform: scale(0.97); }
.rsa .btn:disabled { opacity: 0.4; cursor: default; }
.rsa .btn:hover:not(:disabled) { background: var(--muted); }
.rsa .btn.primary { background: var(--primary); color: #fff; }
.rsa .btn.primary:hover:not(:disabled) { background: var(--primary-deep); }
.rsa .btn.outline { border-color: var(--border); }
.rsa .btn.link { color: var(--primary); }
.rsa .btn.icon { width: 44px; padding: 0; }
.rsa :is(button, a, input, textarea):focus-visible, .rsa .target:focus-within {
  outline: none; box-shadow: 0 0 0 3px color-mix(in oklch, var(--primary) 50%, transparent);
}

.rsa .notice { margin-top: -24px; padding: 6px 8px 6px 16px; border: 1px solid var(--border); border-radius: 10px; background: var(--muted); flex-wrap: nowrap; }
.rsa .slots { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 12px; }
.rsa .slot { min-height: 48px; display: flex; align-items: center; padding: 12px 16px; border: 1px solid var(--border); border-radius: 10px; font-weight: 500; }
.rsa .card { padding: 20px 24px; border: 1px solid var(--border); border-radius: 16px; gap: 14px; }
.rsa .behind { border-top: 1px solid var(--border); }
.rsa .behind li { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 4px 16px; padding: 12px 0; }
.rsa .behind li + li { border-top: 1px solid var(--border); }
.rsa .scroll { overflow-x: auto; border: 1px solid var(--border); border-radius: 16px; }
.rsa table { width: 100%; min-width: 760px; border-collapse: collapse; text-align: left; }
.rsa :is(th, td) { padding: 12px 8px; font-weight: 400; }
.rsa :is(th, td):first-child { padding-left: 16px; }
.rsa thead th { font-weight: 500; color: var(--muted-fg); }
.rsa tbody tr { border-top: 1px solid var(--border); }
.rsa .num { text-align: right; font-variant-numeric: tabular-nums; }
.rsa .num + td:not(.num), .rsa .num + th:not(.num) { padding-left: 24px; }
.rsa .away li { display: flex; align-items: center; justify-content: space-between; gap: 16px; min-height: 60px; padding: 8px 0; border-bottom: 1px solid var(--border); }

.rsa .veil { position: fixed; inset: 0; z-index: 10; overflow: auto; display: flex; padding: 24px; background: oklch(0.155 0.026 265.5 / 0.5); }
.rsa .dialog { width: 100%; max-width: 520px; margin: auto; padding: 28px; gap: 24px; border: 1px solid var(--border); border-radius: 16px; background: var(--bg); outline: none; }
.rsa fieldset { border: 0; min-width: 0; gap: 8px; }
.rsa legend { padding: 0; margin-bottom: 8px; font-weight: 500; }
.rsa .target { display: flex; align-items: center; gap: 12px; min-height: 48px; padding: 8px 16px; border: 1px solid var(--border); border-radius: 10px; cursor: pointer; }
.rsa .target.on { border-color: var(--primary); background: color-mix(in srgb, var(--primary) 6%, var(--bg)); }
.rsa .target input { margin: 0; width: 16px; height: 16px; accent-color: var(--primary); box-shadow: none; }
.rsa .effect { padding: 16px; gap: 6px; border-radius: 10px; background: var(--muted); }
.rsa .field { gap: 6px; }
.rsa .input { width: 100%; min-height: 44px; padding: 10px 12px; border: 1px solid var(--border); border-radius: 8px; background: var(--bg); color: var(--fg); font: inherit; resize: vertical; }
.rsa .check { min-height: 44px; display: flex; align-items: center; gap: 10px; font-weight: 500; cursor: pointer; }
.rsa .check input { margin: 0; width: 18px; height: 18px; accent-color: var(--primary); }
.rsa .dates { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; }
.rsa .more { padding-top: 16px; gap: 4px; border-top: 1px solid var(--border); }
.rsa .more .row { margin-left: -16px; }
.rsa .end { justify-content: flex-end; }

.rsa .harness { display: flex; flex-wrap: wrap; gap: 12px 20px; padding: 12px 16px; border-bottom: 1px dashed var(--border); font-size: 13px; line-height: 18px; }
.rsa .harness label { display: inline-flex; align-items: center; gap: 6px; }
.rsa .harness select { font: inherit; padding: 4px 6px; background: var(--bg); color: var(--fg); border: 1px solid var(--border); border-radius: 6px; }
@media (max-width: 860px) { .rsa .slots { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
@media (max-width: 480px) {
  .rsa .page { padding: 24px 16px 48px; }
  .rsa .card { padding: 16px; }
  .rsa .dialog { padding: 20px; }
}
@media (prefers-reduced-motion: reduce) { .rsa .btn { transition: none; } .rsa .btn:active { transform: none; } }
`;

/* ------------------------------------------------------------------ */
/* Page sections                                                       */
/* ------------------------------------------------------------------ */

function ShowingNow({ options }) {
  return (
    <section className="stack" style={{ gap: 16 }}>
      <h2>Clients see these now</h2>
      <div className="slots">
        {shownOn(options, TODAY).map((option) => (
          <div key={option.id} className="stack" style={{ gap: 8 }}>
            <div className="slot">{option.label}</div>
            <span className="soft">
              {isPinned(option, TODAY)
                ? `Pinned until ${day(option.pin.to)}`
                : `${requests(count(options, option, 'days90'))} in 90 days`}
            </span>
          </div>
        ))}
      </div>
    </section>
  );
}

function Suggestion({ options, option, canManage, act }) {
  const [open, setOpen] = useState(false);
  const closest = options.find((other) => other.id === option.closest);
  const from = `${requests(option.all)} from ${plural(option.companies, 'company', 'companies')}`;
  return (
    <div className="card stack">
      <div className="stack" style={{ gap: 4 }}>
        <h3>{option.label}</h3>
        <p>Fills the box with: “{option.text}…”</p>
        <p className="soft">
          {from}. {closest ? `Closest to “${closest.label}”.` : 'Not close to any existing option.'}
        </p>
      </div>
      <div className="row">
        {canManage && (
          <>
            <button
              type="button"
              className="btn primary"
              aria-label={`Approve ${option.label}`}
              onClick={() => act.approve(option)}
            >
              Approve
            </button>
            <button
              type="button"
              className="btn outline"
              aria-label={`Edit ${option.label}`}
              onClick={() => act.openEdit(option)}
            >
              Edit
            </button>
            <button
              type="button"
              className="btn outline"
              aria-label={`Merge ${option.label}`}
              onClick={() => act.openMerge(option)}
            >
              Merge
            </button>
            <button
              type="button"
              className="btn"
              aria-label={`Hide ${option.label}`}
              onClick={() => act.hide(option)}
            >
              Hide
            </button>
          </>
        )}
        <button
          type="button"
          className="btn link"
          style={{ marginLeft: 'auto' }}
          aria-expanded={open}
          onClick={() => setOpen(!open)}
        >
          {open ? 'Close requests' : 'See the requests'}
        </button>
      </div>
      {open && (
        <ul className="behind">
          {option.requests.map((request) => (
            <li key={request.title}>
              <a href="#request">{request.title}</a>
              <span className="soft">{request.meta}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function Suggestions({ options, canManage, act }) {
  const waiting = options.filter((option) => option.status === 'suggested');
  return (
    <section className="stack" style={{ gap: 16 }}>
      <div className="stack" style={{ gap: 4 }}>
        <h2>Suggested from requests</h2>
        <p className="soft">
          {waiting.length > 0
            ? "Clients won't see these until they're approved."
            : "Nothing to review. New suggestions appear here when a request doesn't fit an existing option."}
        </p>
      </div>
      {waiting.map((option) => (
        <Suggestion
          key={option.id}
          options={options}
          option={option}
          canManage={canManage}
          act={act}
        />
      ))}
    </section>
  );
}

function pinLine(option) {
  if (!option.pin || option.pin.to < TODAY) return null;
  return isPinned(option, TODAY)
    ? `Pinned until ${day(option.pin.to)}`
    : `Pinned from ${day(option.pin.from)}`;
}

function LiveOptions({ options, canManage, act }) {
  const live = options.filter((option) => option.status === 'live');
  const shown = shownOn(options, TODAY).map((option) => option.id);
  return (
    <section className="stack" style={{ gap: 16 }}>
      <div className="stack" style={{ gap: 4 }}>
        <h2>Live options</h2>
        <p className="soft">Pinned options show first, then the rest in this order.</p>
      </div>
      <div className="scroll">
        <table>
          <thead>
            <tr>
              {canManage && (
                <th scope="col" style={{ width: '12%' }}>
                  Order
                </th>
              )}
              <th scope="col">Option</th>
              <th scope="col" className="num" style={{ width: '13%' }}>
                Last 90 days
              </th>
              <th scope="col" className="num" style={{ width: '10%' }}>
                All time
              </th>
              <th scope="col" style={{ width: '17%' }}>
                Clients
              </th>
              {canManage && <th scope="col" style={{ width: '9%' }} aria-label="Actions" />}
            </tr>
          </thead>
          <tbody>
            {live.map((option, i) => {
              const place = shown.indexOf(option.id);
              return (
                <tr key={option.id}>
                  {canManage && (
                    <td style={{ padding: 8 }}>
                      <div style={{ display: 'flex' }}>
                        <button
                          type="button"
                          className="btn icon"
                          aria-label={`Move ${option.label} up`}
                          disabled={i === 0}
                          onClick={() => act.swap(live[i - 1], option)}
                        >
                          <ChevronUp size={16} aria-hidden="true" />
                        </button>
                        <button
                          type="button"
                          className="btn icon"
                          aria-label={`Move ${option.label} down`}
                          disabled={i === live.length - 1}
                          onClick={() => act.swap(option, live[i + 1])}
                        >
                          <ChevronDown size={16} aria-hidden="true" />
                        </button>
                      </div>
                    </td>
                  )}
                  <th scope="row">
                    <div className="strong">{option.label}</div>
                    <div className="soft">{option.text}…</div>
                  </th>
                  <td className="num strong">{count(options, option, 'days90')}</td>
                  <td className="num soft">{count(options, option, 'all')}</td>
                  <td>
                    <div>{place < 0 ? 'Not showing' : `Showing ${PLACES[place]}`}</div>
                    <div className="soft">{pinLine(option)}</div>
                  </td>
                  {canManage && (
                    <td style={{ padding: 8 }}>
                      <button
                        type="button"
                        className="btn link"
                        aria-label={`Edit ${option.label}`}
                        onClick={() => act.openEdit(option)}
                      >
                        Edit
                      </button>
                    </td>
                  )}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function AwayOptions({ options, canManage, act }) {
  const away = options.filter(isAway);
  if (away.length === 0) return null;
  return (
    <section className="stack" style={{ gap: 8 }}>
      <h2>Hidden and merged</h2>
      <p className="soft">
        Clients don&apos;t see these. Balo still recognises them, so they won&apos;t be suggested
        again.
      </p>
      <ul className="away">
        {away.map((option) => {
          const target = options.find((other) => other.id === option.mergedInto);
          return (
            <li key={option.id}>
              <div>
                <div className="strong">{option.label}</div>
                <div className="soft">
                  {target
                    ? `Merged into “${target.label}”, ${requests(option.all)} counted there`
                    : `Hidden, ${requests(option.all)}`}
                </div>
              </div>
              {canManage && (
                <button
                  type="button"
                  className="btn link"
                  aria-label={`${target ? 'Undo merge of' : 'Restore'} ${option.label}`}
                  onClick={() => act.restore(option)}
                >
                  {target ? 'Undo merge' : 'Restore'}
                </button>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/* ------------------------------------------------------------------ */
/* Dialogs                                                             */
/* ------------------------------------------------------------------ */

function Dialog({ title, onClose, children }) {
  const ref = useRef(null);
  useEffect(() => ref.current?.focus(), []);
  return (
    <div className="veil">
      <div
        ref={ref}
        className="dialog stack"
        role="dialog"
        aria-modal="true"
        aria-label={title}
        tabIndex={-1}
        onKeyDown={(event) => event.key === 'Escape' && onClose()}
      >
        {children}
      </div>
    </div>
  );
}

function MergeDialog({ options, option, onMerge, onClose }) {
  const targets = options.filter((other) => other.status === 'live' && other.id !== option.id);
  const [targetId, setTargetId] = useState(
    targets.some((other) => other.id === option.closest) ? option.closest : null
  );
  const target = targets.find((other) => other.id === targetId);
  const title = `Merge “${option.label}”`;
  return (
    <Dialog title={title} onClose={onClose}>
      <div className="stack" style={{ gap: 6 }}>
        <h2>{title}</h2>
        <p className="soft">Choose the option that already covers the same need.</p>
      </div>
      <fieldset className="stack">
        <legend>Merge into</legend>
        {targets.map((other) => (
          <label key={other.id} className={`target ${other.id === targetId ? 'on' : ''}`}>
            <input
              type="radio"
              name="target"
              checked={other.id === targetId}
              onChange={() => setTargetId(other.id)}
            />
            <span className="strong" style={{ flex: 1 }}>
              {other.label}
            </span>
            {other.id === option.closest && <span className="soft">Closest match</span>}
          </label>
        ))}
      </fieldset>
      {target && (
        <div className="effect stack">
          <span className="strong">
            “{target.label}” goes from {count(options, target, 'all')} to{' '}
            {requests(count(options, target, 'all') + count(options, option, 'all'))}.
          </span>
          <span>Future requests like these count there too. You can undo this at any time.</span>
        </div>
      )}
      <div className="row end">
        <button type="button" className="btn" onClick={onClose}>
          Cancel
        </button>
        <button
          type="button"
          className="btn primary"
          disabled={!target}
          onClick={() => onMerge(option, target)}
        >
          Merge
        </button>
      </div>
    </Dialog>
  );
}

const FORM_WORDS = {
  new: { title: 'Add an option', save: 'Add option', done: 'Added' },
  suggested: { title: 'Edit suggestion', save: 'Save and approve', done: 'Approved' },
  live: { title: 'Edit option', save: 'Save', done: 'Saved' },
};

function OptionDialog({ options, option, act, onClose }) {
  const [label, setLabel] = useState(option.label);
  const [text, setText] = useState(option.text);
  const [pinned, setPinned] = useState(Boolean(option.pin));
  const [from, setFrom] = useState(option.pin?.from ?? TODAY);
  const [to, setTo] = useState(option.pin?.to ?? '2027-01-31');
  const words = FORM_WORDS[option.status];
  const next = {
    ...option,
    status: 'live',
    label: label.trim(),
    text: text.trim(),
    pin: pinned ? { from, to } : null,
  };
  const updated =
    option.status === 'new'
      ? [...options, next]
      : options.map((other) => (other.id === option.id ? next : other));
  const datesOk = !pinned || (from !== '' && to !== '' && from <= to);
  const isLast = options.filter((other) => other.status === 'live').length <= SLOTS;

  return (
    <Dialog title={words.title} onClose={onClose}>
      <h2>{words.title}</h2>
      <div className="stack" style={{ gap: 20 }}>
        <div className="field stack">
          <div className="row between">
            <label className="strong" htmlFor="starter-label">
              Label
            </label>
            <span className="soft">
              {label.length} / {LABEL_MAX}
            </span>
          </div>
          <input
            id="starter-label"
            className="input"
            maxLength={LABEL_MAX}
            value={label}
            onChange={(event) => setLabel(event.target.value)}
          />
        </div>
        <div className="field stack">
          <label className="strong" htmlFor="starter-text">
            What it fills in
          </label>
          <textarea
            id="starter-text"
            className="input"
            rows={3}
            value={text}
            onChange={(event) => setText(event.target.value)}
          />
          <span className="soft">Leave the sentence unfinished so the client completes it.</span>
        </div>
        <div className="stack" style={{ gap: 12 }}>
          <label className="check">
            <input type="checkbox" checked={pinned} onChange={() => setPinned(!pinned)} />
            Pin to the front for a set time
          </label>
          {pinned && (
            <>
              <div className="dates">
                <div className="field stack">
                  <label htmlFor="pin-from">First day</label>
                  <input
                    id="pin-from"
                    className="input"
                    type="date"
                    value={from}
                    onChange={(event) => setFrom(event.target.value)}
                  />
                </div>
                <div className="field stack">
                  <label htmlFor="pin-to">Last day</label>
                  <input
                    id="pin-to"
                    className="input"
                    type="date"
                    value={to}
                    onChange={(event) => setTo(event.target.value)}
                  />
                </div>
              </div>
              <span aria-live="polite">{describePin(updated, next)}</span>
            </>
          )}
        </div>
      </div>
      {option.status === 'live' && (
        <div className="more stack">
          <div className="row">
            <button
              type="button"
              className="btn"
              disabled={isLast}
              onClick={() => act.openMerge(option)}
            >
              Merge into another
            </button>
            <button
              type="button"
              className="btn"
              disabled={isLast}
              onClick={() => act.hide(option)}
            >
              Hide from clients
            </button>
          </div>
          {isLast && (
            <span className="soft">
              Clients always see four options, so add or approve another first.
            </span>
          )}
        </div>
      )}
      <div className="row end">
        <button type="button" className="btn" onClick={onClose}>
          Cancel
        </button>
        <button
          type="button"
          className="btn primary"
          disabled={next.label === '' || next.text === '' || !datesOk}
          onClick={() => act.save(updated, `${words.done} “${next.label}”.`)}
        >
          {words.save}
        </button>
      </div>
    </Dialog>
  );
}

/* ------------------------------------------------------------------ */
/* Page                                                                */
/* ------------------------------------------------------------------ */

const BLANK = { id: 'new', status: 'new', label: '', text: '', days90: 0, all: 0, pin: null };
const RENEWAL = {
  ...BLANK,
  label: 'Get ready for renewal',
  text: 'Our Salesforce contract renews soon. Before then we want to',
  pin: { from: '2027-01-05', to: '2027-02-15' },
};

function initialOptions(state) {
  if (state === 'quiet') return OPTIONS.filter((option) => option.status !== 'suggested');
  if (state === 'four') return OPTIONS.filter((option) => option.id !== 'health');
  return OPTIONS;
}

function initialDialog(state) {
  if (state === 'merge') {
    return { kind: 'merge', option: OPTIONS.find((option) => option.id === 'duplicates') };
  }
  return state === 'add' ? { kind: 'edit', option: RENEWAL } : null;
}

function StartersPage({ state }) {
  const [options, setOptions] = useState(() => initialOptions(state));
  const [dialog, setDialog] = useState(() => initialDialog(state));
  const [undo, setUndo] = useState(null);
  const canManage = state !== 'readonly';
  const added = useRef(0);

  const save = (next, message) => {
    setUndo({ message, options });
    setOptions(next);
    setDialog(null);
  };
  const change = (option, patch, message) =>
    save(
      options.map((other) => (other.id === option.id ? { ...other, ...patch } : other)),
      message
    );
  const openAdd = () => {
    added.current += 1;
    setDialog({ kind: 'edit', option: { ...BLANK, id: `new-${added.current}` } });
  };

  const act = {
    save,
    openEdit: (option) => setDialog({ kind: 'edit', option }),
    openMerge: (option) => setDialog({ kind: 'merge', option }),
    approve: (option) => change(option, { status: 'live' }, `Approved “${option.label}”.`),
    hide: (option) =>
      change(option, { status: 'hidden', was: option.status, pin: null }, `Hid “${option.label}”.`),
    merge: (option, target) =>
      change(
        option,
        { status: 'merged', was: option.status, mergedInto: target.id, pin: null },
        `Merged “${option.label}” into “${target.label}”.`
      ),
    restore: (option) =>
      change(
        option,
        { status: option.was ?? 'suggested', mergedInto: null },
        `Restored “${option.label}”.`
      ),
    swap: (a, b) => {
      setUndo(null);
      setOptions(options.map((other) => (other === a ? b : other === b ? a : other)));
    },
  };

  return (
    <div className="page stack">
      <header className="row between" style={{ alignItems: 'flex-start' }}>
        <div className="stack" style={{ gap: 6, maxWidth: 620 }}>
          <h1>Starter suggestions</h1>
          <p className="soft">
            The four options clients can start from when they describe a project. Balo learns new
            ones from submitted requests.
          </p>
        </div>
        {canManage && (
          <button type="button" className="btn primary" onClick={openAdd}>
            Add option
          </button>
        )}
      </header>

      <div aria-live="polite" style={{ display: 'contents' }}>
        {undo && (
          <div className="notice row between">
            <span>{undo.message}</span>
            <button
              type="button"
              className="btn link"
              onClick={() => {
                setOptions(undo.options);
                setUndo(null);
              }}
            >
              Undo
            </button>
          </div>
        )}
      </div>

      <ShowingNow options={options} />
      <Suggestions options={options} canManage={canManage} act={act} />
      <LiveOptions options={options} canManage={canManage} act={act} />
      <AwayOptions options={options} canManage={canManage} act={act} />

      {dialog?.kind === 'merge' && (
        <MergeDialog
          options={options}
          option={dialog.option}
          onMerge={act.merge}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog?.kind === 'edit' && (
        <OptionDialog
          options={options}
          option={dialog.option}
          act={act}
          onClose={() => setDialog(null)}
        />
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Harness                                                             */
/* ------------------------------------------------------------------ */

const STATES = [
  ['normal', 'Two to review'],
  ['merge', 'Merging'],
  ['add', 'Adding with a pin'],
  ['quiet', 'Nothing to review'],
  ['four', 'Only four live'],
  ['readonly', 'Read-only staff'],
];

function initialState() {
  if (typeof window === 'undefined') return 'normal';
  const asked = new URLSearchParams(window.location.search).get('state');
  return STATES.some(([key]) => key === asked) ? asked : 'normal';
}

export default function RequestStartersAdminReference() {
  const [state, setState] = useState(initialState);
  const [theme, setTheme] = useState('light');
  return (
    <div className="rsa" data-theme={theme}>
      <style>{CSS}</style>
      <div className="harness">
        <label>
          State
          <select value={state} onChange={(event) => setState(event.target.value)}>
            {STATES.map(([key, name]) => (
              <option key={key} value={key}>
                {name}
              </option>
            ))}
          </select>
        </label>
        <label>
          Theme
          <select value={theme} onChange={(event) => setTheme(event.target.value)}>
            <option value="light">Light</option>
            <option value="dark">Dark</option>
          </select>
        </label>
      </div>
      <StartersPage key={state} state={state} />
    </div>
  );
}
